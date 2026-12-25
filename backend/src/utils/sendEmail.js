const axios = require("axios");
const { Resend } = require("resend");

/**
 * Send email over HTTPS (works on Render Free Tier where SMTP ports are blocked).
 * Priority:
 *  1. Google Apps Script Web App (GAS_MAIL_URL + GAS_MAIL_SECRET) — free, best Gmail delivery
 *  2. Brevo Transactional API (BREVO_API_KEY + BREVO_SENDER_EMAIL) — free, 300/day
 *  3. Resend API (RESEND_API_KEY + RESEND_FROM with a verified custom domain)
 */
const sendViaAppsScript = async ({ to, subject, text, html }) => {
  const url = process.env.GAS_MAIL_URL;
  const secret = process.env.GAS_MAIL_SECRET;

  const response = await axios.post(
    url,
    { secret, to, subject, text: text || "", html: html || "" },
    {
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      maxRedirects: 5,
      timeout: 15000,
    }
  );

  const data = typeof response.data === "string"
    ? JSON.parse(response.data)
    : response.data;

  if (!data || data.ok !== true) {
    throw new Error(data?.error || "Apps Script mailer rejected the request");
  }

  console.log("✅ Email sent via Google Apps Script", {
    to,
    remainingQuota: data.remainingQuota,
  });
  return data;
};

const sendViaBrevo = async ({ to, subject, text, html }) => {
  const response = await axios.post(
    "https://api.brevo.com/v3/smtp/email",
    {
      sender: {
        name: process.env.BREVO_SENDER_NAME || "DhanRekha",
        email: process.env.BREVO_SENDER_EMAIL,
      },
      to: [{ email: to }],
      subject,
      textContent: text || undefined,
      htmlContent: html || undefined,
    },
    {
      headers: {
        "api-key": process.env.BREVO_API_KEY,
        "Content-Type": "application/json",
      },
      timeout: 15000,
    }
  );

  console.log("✅ Email sent via Brevo", { to, messageId: response.data?.messageId });
  return response.data;
};

const sendViaResend = async ({ to, subject, text, html }) => {
  const resend = new Resend(process.env.RESEND_API_KEY);
  const from = process.env.RESEND_FROM || "DhanRekha <onboarding@resend.dev>";

  const { data, error } = await resend.emails.send({
    from,
    to,
    subject,
    text: text || undefined,
    html,
  });

  if (error) {
    throw new Error(error.message || "Resend API error");
  }

  console.log("✅ Email sent via Resend", data);
  return data;
};

const sendEmail = async ({ to, subject, text, html }) => {
  try {
    if (!to || !subject) {
      throw new Error("Recipient email and subject are required");
    }

    if (process.env.GAS_MAIL_URL && process.env.GAS_MAIL_SECRET) {
      return await sendViaAppsScript({ to, subject, text, html });
    }

    if (process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL) {
      return await sendViaBrevo({ to, subject, text, html });
    }

    if (process.env.RESEND_API_KEY) {
      return await sendViaResend({ to, subject, text, html });
    }

    throw new Error("No email provider configured (set GAS_MAIL_URL & GAS_MAIL_SECRET)");
  } catch (error) {
    const details = error?.response?.data || error?.message || error;
    console.error("❌ Email send failed:", details);
    throw new Error(error?.message || "Email could not be sent");
  }
};

module.exports = { sendEmail };
