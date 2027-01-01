const webpush = require('web-push');
const cron = require('node-cron');
const User = require('../models/user.model');
const { expireStaleOtpLogs } = require('../utils/otpLog.util');
const { expireStaleEmailOtpLogs } = require('../utils/emailOtpLog.util');

// Initialize WebPush with VAPID keys
const vapidContact = process.env.EMAIL_USER
  ? `mailto:${process.env.EMAIL_USER}`
  : 'mailto:support@dhanrekha.com';

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    vapidContact,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  console.log('✅ WebPush VAPID details configured successfully.');
} else {
  console.warn('⚠️ WebPush VAPID keys not configured in .env!');
}

exports.getVapidPublicKey = () => {
  return process.env.VAPID_PUBLIC_KEY || null;
};

exports.getSettings = async (userId) => {
  const user = await User.findById(userId).select('reminderSettings');
  if (!user) throw new Error('User not found');
  const rs = user.reminderSettings || {};
  return {
    enabled: !!rs.enabled,
    activityAlerts: rs.activityAlerts !== false,
    time: rs.time || '21:00',
    timezone: rs.timezone || 'Asia/Kolkata'
  };
};

// Unwrap proxy/support URLs injected by privacy browsers (e.g. Ulaa wraps FCM endpoints)
function normalizePushEndpoint(rawEndpoint) {
  if (!rawEndpoint || typeof rawEndpoint !== 'string') return rawEndpoint;
  try {
    const parsed = new URL(rawEndpoint);
    const wrapped = parsed.searchParams.get('path');
    if (wrapped && wrapped.startsWith('https://')) {
      return wrapped;
    }
  } catch (_) {
    // Keep original endpoint if not a valid URL
  }
  return rawEndpoint;
}

exports.saveSubscription = async (userId, subscription, reminderSettings, origin = '') => {
  const user = await User.findById(userId);
  if (!user) throw new Error('User not found');

  if (reminderSettings) {
    user.reminderSettings = {
      ...user.reminderSettings.toObject(),
      ...reminderSettings
    };
  }

  if (subscription && subscription.endpoint) {
    const cleanEndpoint = normalizePushEndpoint(subscription.endpoint);
    const existingSub = user.pushSubscriptions.find(
      (sub) => normalizePushEndpoint(sub.endpoint) === cleanEndpoint
    );
    if (!existingSub) {
      user.pushSubscriptions.push({ ...subscription, endpoint: cleanEndpoint, origin });
    } else if (origin && existingSub.origin !== origin) {
      existingSub.origin = origin;
    }
  }

  await user.save();
  return {
    reminderSettings: user.reminderSettings,
    subscriptionCount: user.pushSubscriptions.length
  };
};

exports.sendNotificationToUser = async (userId, payload) => {
  const user = await User.findById(userId);
  if (!user || !user.pushSubscriptions || user.pushSubscriptions.length === 0) {
    return { sent: 0, failed: 0 };
  }

  const payloadString = JSON.stringify(payload);
  const deadSubscriptions = [];
  let sentCount = 0;

  const isProdServer = !!(process.env.RENDER || process.env.NODE_ENV === 'production');

  for (const sub of user.pushSubscriptions) {
    // Prevent live production alerts from firing into old localhost dev subscriptions
    if (isProdServer && sub.origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(sub.origin)) {
      continue;
    }
    const targetEndpoint = normalizePushEndpoint(sub.endpoint);
    try {
      await webpush.sendNotification(
        {
          endpoint: targetEndpoint,
          keys: {
            p256dh: sub.keys.p256dh,
            auth: sub.keys.auth
          }
        },
        payloadString
      );
      sentCount++;
    } catch (err) {
      // Status 410 (Gone) or 404 means the subscription expired/unsubscribed
      if (err.statusCode === 410 || err.statusCode === 404) {
        deadSubscriptions.push(sub.endpoint);
      } else {
        console.warn(`WebPush delivery error (${err.statusCode || 'no-status'}) for ${targetEndpoint}:`, err.message);
      }
    }
  }

  // Clean up any dead/expired subscriptions
  if (deadSubscriptions.length > 0) {
    user.pushSubscriptions = user.pushSubscriptions.filter(
      (sub) => !deadSubscriptions.includes(sub.endpoint)
    );
    await user.save();
  }

  return { sent: sentCount, failed: deadSubscriptions.length };
};

exports.sendTestNotification = async (userId) => {
  const user = await User.findById(userId);
  const rawName = (user?.name || '').trim();
  const firstName = rawName.split(' ')[0];
  const greeting = firstName ? `Hi ${firstName.charAt(0).toUpperCase() + firstName.slice(1)}` : 'Hello';

  const testPayload = {
    title: '🔔 Daily Reminders Active • Dhan₹ekha',
    body: `${greeting}, your daily expense reminder is working smoothly! Tap anytime to log expenses.`,
    icon: '/assets/icons/icon-192.png',
    badge: '/assets/icons/icon-72.png',
    url: '/dashboard?action=add-expense',
    data: {
      action: 'add-expense',
      url: '/dashboard?action=add-expense'
    }
  };

  const result = await exports.sendNotificationToUser(userId, testPayload);
  return result;
};

// Format INR cleanly for push notification messages
function fmtINR(amount) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function fmtShortDate(dateVal) {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtMonthKey(monthKey) {
  const [y, m] = String(monthKey || '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return monthKey || 'Month';
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function fmtIstTime(dateVal) {
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).toUpperCase();
}

function buildAuditMonthUrl(monthKey) {
  const [y, m] = String(monthKey || '').split('-');
  if (y && m) return `/monthly?year=${y}&month=${String(m).padStart(2, '0')}`;
  return '/monthly';
}

function buildActivityPayload(event = {}) {
  const base = {
    icon: '/assets/icons/icon-192.png',
    badge: '/assets/icons/icon-72.png',
    tag: `dr-activity-${event.type || 'general'}`
  };

  switch (event.type) {
    case 'expense_created': {
      const cat = event.category || 'Expense';
      const desc = event.description ? ` • ${event.description}` : '';
      const overNote = event.isOverBudget ? ' (⚠️ Over monthly balance)' : '';
      return {
        ...base,
        title: `💸 Expense Added • ${fmtINR(event.amount)}`,
        body: `${cat}${desc}${overNote}`,
        url: '/monthly',
        data: { action: 'expense_created', url: '/monthly' }
      };
    }
    case 'expense_updated':
      return {
        ...base,
        title: `✏️ Expense Updated • ${fmtINR(event.amount)}`,
        body: `${event.category || 'Expense'}${event.date ? ` • ${fmtShortDate(event.date)}` : ''}`,
        url: '/monthly',
        data: { action: 'expense_updated', url: '/monthly' }
      };
    case 'expense_deleted':
      return {
        ...base,
        title: `🗑️ Expense Deleted • ${fmtINR(event.amount)}`,
        body: `${event.category || 'Expense'}${event.date ? ` • Removed from ${fmtShortDate(event.date)}` : ''}`,
        url: '/monthly',
        data: { action: 'expense_deleted', url: '/monthly' }
      };
    case 'expense_bulk':
      return {
        ...base,
        title: `🧾 ${event.count || 0} Expenses Added • ${fmtINR(event.total)}`,
        body: 'Saved via Bulk Entry. Tap to review on Dashboard.',
        url: '/dashboard',
        data: { action: 'expense_bulk', url: '/dashboard' }
      };
    case 'income_created':
      return {
        ...base,
        title: `💰 Income Added • +${fmtINR(event.amount)}`,
        body: `${event.source || 'Income'}${event.date ? ` • ${fmtShortDate(event.date)}` : ''}`,
        url: '/monthly',
        data: { action: 'income_created', url: '/monthly' }
      };
    case 'income_updated':
      return {
        ...base,
        title: `✏️ Income Updated • +${fmtINR(event.amount)}`,
        body: `${event.source || 'Income'}${event.date ? ` • ${fmtShortDate(event.date)}` : ''}`,
        url: '/monthly',
        data: { action: 'income_updated', url: '/monthly' }
      };
    case 'income_deleted':
      return {
        ...base,
        title: `🗑️ Income Deleted • ${fmtINR(event.amount)}`,
        body: `${event.source || 'Income'}${event.date ? ` • Removed from ${fmtShortDate(event.date)}` : ''}`,
        url: '/monthly',
        data: { action: 'income_deleted', url: '/monthly' }
      };
    case 'patch_created':
      return {
        ...base,
        title: `⚡ Patch Saved • ${event.name || 'Template'}`,
        body: `${fmtINR(event.amount)} • ${event.category || 'General'} quick-fill ready.`,
        url: '/patches',
        data: { action: 'patch_created', url: '/patches' }
      };
    case 'patch_updated':
      return {
        ...base,
        title: `⚡ Patch Updated • ${event.name || 'Template'}`,
        body: `${fmtINR(event.amount)} • ${event.category || 'General'}`,
        url: '/patches',
        data: { action: 'patch_updated', url: '/patches' }
      };
    case 'patch_deleted':
      return {
        ...base,
        title: `🗑️ Patch Deleted • ${event.name || 'Template'}`,
        body: 'Removed from your quick-fill patches.',
        url: '/patches',
        data: { action: 'patch_deleted', url: '/patches' }
      };
    case 'category_created':
      return {
        ...base,
        title: `🏷️ Category Added • ${event.name || 'Category'}`,
        body: 'Ready to use in expenses & budgets.',
        url: '/dashboard',
        data: { action: 'category_created', url: '/dashboard' }
      };
    case 'category_updated':
      return {
        ...base,
        title: `🏷️ Category Updated • ${event.name || 'Category'}`,
        body: 'Updated across your dashboard & budgets.',
        url: '/dashboard',
        data: { action: 'category_updated', url: '/dashboard' }
      };
    case 'category_deleted':
      return {
        ...base,
        title: `🗑️ Category Removed • ${event.name || 'Category'}`,
        body: event.reassignTo ? `Existing items moved to ${event.reassignTo}.` : 'Removed from your categories.',
        url: '/dashboard',
        data: { action: 'category_deleted', url: '/dashboard' }
      };
    case 'budget_updated':
      return {
        ...base,
        title: `🎯 Budget Set • ${event.category || 'Category'}`,
        body: event.scope === 'month' && event.month && event.year
          ? `Set to ${fmtINR(event.amount)} for ${event.month}/${event.year}.`
          : `Default monthly limit set to ${fmtINR(event.amount)}.`,
        url: '/monthly',
        data: { action: 'budget_updated', url: '/monthly' }
      };
    case 'budget_bulk':
      return {
        ...base,
        title: `🎯 Budgets Updated`,
        body: `${event.saved || 0} saved${event.removed ? `, ${event.removed} cleared` : ''}.`,
        url: '/monthly',
        data: { action: 'budget_bulk', url: '/monthly' }
      };
    case 'budget_deleted':
      return {
        ...base,
        title: `🎯 Budget Cleared • ${event.category || 'Category'}`,
        body: 'Monthly limit removed.',
        url: '/monthly',
        data: { action: 'budget_deleted', url: '/monthly' }
      };
    case 'report_downloaded':
      return {
        ...base,
        title: `📄 Report Downloaded`,
        body: event.label || 'Your Dhan₹ekha report PDF is ready.',
        url: event.url || '/dashboard',
        data: { action: 'report_downloaded', url: event.url || '/dashboard' }
      };
    case 'audit_unlocked': {
      const monthLabel = fmtMonthKey(event.monthKey);
      const url = buildAuditMonthUrl(event.monthKey);
      const untilIst = event.unlockedUntil ? fmtIstTime(event.unlockedUntil) : '';
      return {
        ...base,
        tag: 'dr-audit-lock',
        requireInteraction: true,
        title: `🔓 Edit & Delete Unlocked • ${monthLabel}`,
        body: `10:00 left${untilIst ? ` • Auto-locks at ${untilIst} IST` : ''}. Tap to open ${monthLabel}.`,
        url,
        data: { action: 'audit_unlocked', url, monthKey: event.monthKey }
      };
    }
    case 'audit_locked': {
      const monthLabel = fmtMonthKey(event.monthKey);
      const url = buildAuditMonthUrl(event.monthKey);
      const atIst = fmtIstTime(Date.now());
      return {
        ...base,
        tag: 'dr-audit-lock',
        title: `🔒 Edit & Delete Locked • ${monthLabel}`,
        body: `Locked manually at ${atIst} IST. Tap to view ${monthLabel}.`,
        url,
        data: { action: 'audit_locked', url, monthKey: event.monthKey }
      };
    }
    case 'audit_auto_locked': {
      const monthLabel = fmtMonthKey(event.monthKey);
      const url = buildAuditMonthUrl(event.monthKey);
      return {
        ...base,
        tag: 'dr-audit-lock',
        title: `🔒 Edit & Delete Locked • ${monthLabel}`,
        body: `10-minute window ended. ${monthLabel} is read-only again.`,
        url,
        data: { action: 'audit_auto_locked', url, monthKey: event.monthKey }
      };
    }
    default:
      return null;
  }
}

// Non-blocking fire-and-forget real-time activity alert
exports.sendActivityNotification = (userId, event) => {
  if (!userId || !event || !event.type) return;
  const payload = buildActivityPayload(event);
  if (!payload) return;

  setImmediate(async () => {
    try {
      const user = await User.findById(userId).select('reminderSettings pushSubscriptions').lean();
      if (!user) {
        console.warn(`[Activity Push] skipped (${event.type}): user not found`);
        return;
      }
      if (!user.pushSubscriptions || user.pushSubscriptions.length === 0) {
        console.log(`[Activity Push] skipped (${event.type}): no pushSubscriptions saved for user ${userId}`);
        return;
      }
      if (user.reminderSettings && user.reminderSettings.activityAlerts === false) {
        console.log(`[Activity Push] skipped (${event.type}): activityAlerts disabled for user ${userId}`);
        return;
      }
      const res = await exports.sendNotificationToUser(userId, payload);
      console.log(`[Activity Push] ${event.type} -> sent: ${res.sent}, failed: ${res.failed}`);
    } catch (err) {
      console.warn('[Activity Push] skipped:', err.message);
    }
  });
};

// Scheduled job: checks every minute for users whose reminder time has arrived
exports.initReminderCron = () => {
  cron.schedule('* * * * *', async () => {
    try {
      await expireStaleOtpLogs();
      await expireStaleEmailOtpLogs();
      // Format current time in Asia/Kolkata (IST) as HH:mm
      const now = new Date();
      const istTimeStr = now.toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });

      // Find users with reminders enabled for this time
      const usersToRemind = await User.find({
        'reminderSettings.enabled': true,
        'reminderSettings.time': istTimeStr,
        'pushSubscriptions.0': { $exists: true }
      });

      if (usersToRemind.length > 0) {
        console.log(`⏰ [Reminder Cron] Triggering reminders for ${usersToRemind.length} user(s) at ${istTimeStr} IST.`);

        for (const user of usersToRemind) {
          const rawName = (user.name || '').trim();
          const firstName = rawName.split(' ')[0];
          const greeting = firstName ? `Hi ${firstName.charAt(0).toUpperCase() + firstName.slice(1)}` : 'Hello';

          const reminderPayload = {
            title: '🔔 Daily Expense Check-in',
            body: `${greeting}, have you logged all your expenses for today? Take 30 seconds to keep your Dhan₹ekha budget accurate!`,
            icon: '/assets/icons/icon-192.png',
            badge: '/assets/icons/icon-72.png',
            url: '/dashboard?action=add-expense',
            data: {
              action: 'add-expense',
              url: '/dashboard?action=add-expense'
            }
          };

          exports.sendNotificationToUser(user._id, reminderPayload).catch((err) => {
            console.error(`Failed sending reminder to user ${user._id}:`, err);
          });
        }
      }
      // Auto-lock expired temporary Audit Unlock windows and push notification once
      const expiredUsers = await User.find({
        auditTempUnlockedMonth: { $ne: null },
        auditTempUnlockedUntil: { $ne: null, $lte: now }
      }).select('_id auditTempUnlockedMonth auditTempUnlockedUntil').lean();

      for (const expiredUser of expiredUsers) {
        const claimed = await User.findOneAndUpdate(
          {
            _id: expiredUser._id,
            auditTempUnlockedMonth: expiredUser.auditTempUnlockedMonth,
            auditTempUnlockedUntil: { $lte: now }
          },
          {
            $set: {
              auditTempUnlockedMonth: null,
              auditTempUnlockedUntil: null
            }
          },
          { new: false }
        ).select('_id auditTempUnlockedMonth').lean();

        if (claimed && claimed.auditTempUnlockedMonth) {
          exports.sendActivityNotification(claimed._id, {
            type: 'audit_auto_locked',
            monthKey: claimed.auditTempUnlockedMonth
          });
        }
      }
    } catch (err) {
      console.error('Error in Reminder Cron job:', err);
    }
  });

  console.log('⏰ [Reminder Cron] Daily expense reminder scheduler initialized.');
};
