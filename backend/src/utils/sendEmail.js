const axios = require("axios");
const { Resend } = require("resend");

/**
 * Send email over HTTPS (works on Render Free Tier where SMTP ports are blocked).
 * Supports optional `purpose: 'otp'` to route OTP emails through a dedicated second Gmail Apps Script
 * (doubling the free daily quota and isolating signup OTPs from password resets).
 *
 * Priority:
 *  1. Google Apps Script Web App (GAS_OTP_MAIL_URL for purpose='otp', else GAS_MAIL_URL)
 *  2. Brevo Transactional API (BREVO_API_KEY + BREVO_SENDER_EMAIL)
 *  3. Resend API (RESEND_API_KEY + RESEND_FROM with a verified custom domain)
 */
const sendViaAppsScript = async ({ url, secret, label, to, subject, text, html, attachments = [] }) => {
  const payload = { secret, to, subject, text: text || "", html: html || "" };
  if (Array.isArray(attachments) && attachments.length > 0) {
    payload.attachments = attachments.map((att) => ({
      filename: att.filename || "statement.pdf",
      mimeType: att.mimeType || "application/pdf",
      contentBase64: att.contentBase64,
    }));
  }

  const response = await axios.post(
    url,
    payload,
    {
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      maxRedirects: 5,
      timeout: 30000,
    }
  );

  const data = typeof response.data === "string"
    ? JSON.parse(response.data)
    : response.data;

  if (!data || data.ok !== true) {
    throw new Error(data?.error || `${label} mailer rejected the request`);
  }

  console.log(`✅ Email sent via ${label}`, {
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

const sendEmail = async ({ to, subject, text, html, purpose = "reset", attachments = [], appsScriptOnly = false }) => {
  try {
    if (!to || !subject) {
      throw new Error("Recipient email and subject are required");
    }

    // Dedicated Report/Statement Gmail Apps Script when purpose === 'report'
    if (purpose === "report" && process.env.GAS_REPORT_MAIL_URL && process.env.GAS_REPORT_MAIL_SECRET) {
      return await sendViaAppsScript({
        url: process.env.GAS_REPORT_MAIL_URL,
        secret: process.env.GAS_REPORT_MAIL_SECRET,
        label: "Google Apps Script (Report)",
        to,
        subject,
        text,
        html,
        attachments,
      });
    }

    // Dedicated OTP Gmail Apps Script when purpose === 'otp'
    if (purpose === "otp" && process.env.GAS_OTP_MAIL_URL && process.env.GAS_OTP_MAIL_SECRET) {
      return await sendViaAppsScript({
        url: process.env.GAS_OTP_MAIL_URL,
        secret: process.env.GAS_OTP_MAIL_SECRET,
        label: "Google Apps Script (OTP)",
        to,
        subject,
        text,
        html,
        attachments,
      });
    }

    // Default Gmail Apps Script (also serves as safe fallback for OTP if dedicated vars aren't set)
    if (process.env.GAS_MAIL_URL && process.env.GAS_MAIL_SECRET) {
      return await sendViaAppsScript({
        url: process.env.GAS_MAIL_URL,
        secret: process.env.GAS_MAIL_SECRET,
        label: "Google Apps Script",
        to,
        subject,
        text,
        html,
        attachments,
      });
    }

    if (appsScriptOnly) {
      throw new Error("Google Apps Script mailer is not configured (set GAS_MAIL_URL & GAS_MAIL_SECRET).");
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
