const OtpLog = require('../models/otpLog.model');
const { resolveUserNo } = require('./userNo.util');

function formatIstDateTime(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(d);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  return `${map.day}-${map.month}-${map.year} ${map.hour}:${map.minute}:${map.second}`;
}

async function expireStaleOtpLogs() {
  try {
    const res = await OtpLog.updateMany(
      { cActiveFlag: 'A', expireTime: { $lte: new Date() } },
      { $set: { cActiveFlag: 'C', remarks: 'Expired (10 min timeout)' } }
    );
    return res.modifiedCount || 0;
  } catch (err) {
    console.error('OtpLog expire sweep error:', err.message);
    return 0;
  }
}

async function closeUserActiveOtps({ userId = null, userNo = null, channel = null, markUsed = false, remarks = null } = {}) {
  try {
    const filter = { cActiveFlag: 'A' };
    if (userId) filter.userId = userId;
    else if (userNo !== null && userNo !== undefined) filter.userNo = userNo;
    else return;
    if (channel) filter.channel = channel;

    const update = { cActiveFlag: 'C' };
    if (markUsed) {
      update.usedAt = formatIstDateTime(new Date());
      update.remarks = remarks || 'Verified successfully';
    } else if (remarks) {
      update.remarks = remarks;
    }
    await OtpLog.updateMany(filter, { $set: update });
  } catch (err) {
    console.error('OtpLog close error:', err.message);
  }
}

async function recordOtpLog({ userId = null, userNo = null, channel = 'sms', target = null, otp, expireTime }) {
  try {
    await expireStaleOtpLogs();
    const resolvedUserNo = userNo !== null && userNo !== undefined
      ? userNo
      : (userId ? await resolveUserNo(userId).catch(() => null) : null);

    // Close any previous active OTP for the same user & channel
    await closeUserActiveOtps({ userId, userNo: resolvedUserNo, channel, remarks: 'Replaced by newer OTP' });

    const now = new Date();
    const exp = expireTime instanceof Date ? expireTime : new Date(expireTime);
    const alreadyExpired = exp.getTime() <= now.getTime();

    return await OtpLog.create({
      userNo: resolvedUserNo,
      userId,
      channel,
      target: target ? String(target).trim() : null,
      otp: String(otp),
      createdDate: formatIstDateTime(now),
      expireTime: exp,
      expireTimeIst: formatIstDateTime(exp),
      cActiveFlag: alreadyExpired ? 'C' : 'A',
      remarks: alreadyExpired ? 'Expired (10 min timeout)' : 'OTP generated, sending'
    });
  } catch (err) {
    console.error('OtpLog record error:', err.message);
    return null;
  }
}

async function updateOtpSendStatus(otpLogId, sendStatus, sendError = null) {
  try {
    if (!otpLogId) return;
    const setFields = {
      sendStatus,
      sendError: sendError ? String(sendError).slice(0, 300) : null
    };
    if (sendStatus === 'sent') {
      setFields.remarks = 'OTP sent, awaiting verification';
    } else if (sendStatus === 'failed') {
      setFields.cActiveFlag = 'C';
      setFields.remarks = `Send failed: ${String(sendError || 'Unknown error').slice(0, 140)}`;
    }
    await OtpLog.findByIdAndUpdate(otpLogId, { $set: setFields });
  } catch (err) {
    console.error('OtpLog sendStatus update error:', err.message);
  }
}

module.exports = {
  formatIstDateTime,
  expireStaleOtpLogs,
  closeUserActiveOtps,
  recordOtpLog,
  updateOtpSendStatus
};
