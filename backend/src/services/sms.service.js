const FAST2SMS_ENDPOINT = 'https://www.fast2sms.com/dev/bulkV2';

/**
 * Validates and normalizes an Indian 10-digit mobile number (starting with 6-9).
 * Accepts "9876543210", "919876543210", "+91 98765 43210", or "09876543210".
 */
function normalizeIndianPhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(digits)) {
    const err = new Error('Enter a valid 10-digit Indian mobile number.');
    err.statusCode = 400;
    throw err;
  }
  return {
    phone10: digits,
    full: `91${digits}` // stored format compatible with WhatsApp bot msg.from
  };
}

/**
 * Sends a 6-digit OTP SMS using Fast2SMS bulkV2 API.
 * Uses DLT route automatically if FAST2SMS_SENDER_ID + FAST2SMS_TEMPLATE_ID are set,
 * otherwise falls back to Fast2SMS OTP route ("otp").
 */
async function sendPhoneOtpSms(phone10, otp, userName = '') {
  const apiKey = (process.env.FAST2SMS_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('SMS service is not configured yet. Add FAST2SMS_API_KEY in server .env.');
    err.statusCode = 503;
    throw err;
  }

  const senderId = (process.env.FAST2SMS_SENDER_ID || '').trim();
  const templateId = (process.env.FAST2SMS_TEMPLATE_ID || '').trim();
  const configuredRoute = (process.env.FAST2SMS_ROUTE || '').trim().toLowerCase();

  let payload;
  if (senderId && templateId) {
    payload = {
      route: 'dlt',
      sender_id: senderId,
      message: templateId,
      variables_values: String(otp),
      numbers: phone10
    };
  } else if (configuredRoute === 'otp') {
    payload = {
      route: 'otp',
      variables_values: String(otp),
      numbers: phone10
    };
  } else {
    // Quick SMS ("q") — works without DLT or website verification (enable Quick API in Fast2SMS)
    // Keep strictly <= 70 chars (Unicode limit because of '₹') so Fast2SMS bills only 1 SMS credit
    const firstName = String(userName || '').trim().split(/\s+/)[0].replace(/[^\p{L}\p{N}]/gu, '').slice(0, 12);
    const message = firstName
      ? `Hi ${firstName}, Dhan₹ekha OTP: ${otp}. Valid for 10 min. Do not share.`
      : `Your Dhan₹ekha verification OTP is ${otp}. Valid for 10 minutes. Do not share.`;
    payload = {
      route: 'q',
      message,
      numbers: phone10
    };
  }

  const response = await fetch(FAST2SMS_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: apiKey, // Fast2SMS expects raw key (NO "Bearer " prefix)
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  let data = null;
  try {
    data = await response.json();
  } catch (_) {
    data = null;
  }

  if (!response.ok || (data && data.return === false)) {
    const msg = (data && (Array.isArray(data.message) ? data.message.join(', ') : data.message))
      || `Fast2SMS request failed (${response.status}).`;
    const err = new Error(msg);
    err.statusCode = 502;
    throw err;
  }

  return data;
}

module.exports = {
  normalizeIndianPhone,
  sendPhoneOtpSms
};
