const router = require('express').Router();
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const protect = require('../middleware/auth.middleware');
const User = require('../models/user.model');
const SharedLink = require('../models/sharedLink.model');
const expenseService = require('../services/expense.service');
const { resolveUserNo } = require('../utils/userNo.util');

const publicShareLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests. Please try again in a minute.' }
});

const EXPIRY_MS_MAP = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  'never': null
};

function buildShareTitle({ date, year, month, type, search }) {
  const parts = [];
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const [y, m, d] = date.split('-').map(Number);
    parts.push(new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC'
    }));
  } else if (year && month) {
    parts.push(new Date(Date.UTC(Number(year), Number(month) - 1, 1)).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    }));
  } else if (year) {
    parts.push(`Year ${year}`);
  } else if (month) {
    parts.push(`${new Date(Date.UTC(2000, Number(month) - 1, 1)).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })} (All Years)`);
  } else {
    parts.push('All Dates');
  }

  if (search && String(search).trim()) {
    parts.push(`"${String(search).trim().slice(0, 32)}"`);
  }

  if (type === 'income') parts.push('CR Only');
  else if (type === 'expense') parts.push('DR Only');
  else parts.push('CR & DR');

  return parts.join(' • ');
}

function computeStatus(doc) {
  if (doc.revoked) return 'revoked';
  if (doc.expiresAt && new Date(doc.expiresAt).getTime() <= Date.now()) return 'expired';
  return 'active';
}

// POST /api/share — Create a read-only snapshot share link
router.post('/', protect, async (req, res) => {
  try {
    const {
      date = '',
      year = null,
      month = null,
      type = 'all',
      search = '',
      expiryOption = '7d'
    } = req.body || {};

    const safeType = ['all', 'income', 'expense'].includes(type) ? type : 'all';
    const safeExpiryKey = Object.prototype.hasOwnProperty.call(EXPIRY_MS_MAP, expiryOption)
      ? expiryOption
      : '7d';
    const safeDate = (date && /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim()))
      ? String(date).trim()
      : null;
    const safeYear = (!safeDate && year && /^\d{4}$/.test(String(year))) ? Number(year) : null;
    const safeMonth = (!safeDate && month && /^(0?[1-9]|1[0-2])$/.test(String(month))) ? Number(month) : null;
    const safeSearch = String(search || '').trim().slice(0, 60);

    // Store complete snapshot (up to 5,000 rows ≈ ~0.75 MB, well inside MongoDB's 16 MB document limit)
    const MAX_SNAPSHOT_ROWS = 5000;
    const result = await expenseService.getPaginatedTransactions(req.user.id, {
      date: safeDate || undefined,
      year: safeYear || undefined,
      month: safeMonth || undefined,
      type: safeType,
      search: safeSearch || undefined,
      page: 1,
      limit: MAX_SNAPSHOT_ROWS,
      sortBy: 'date',
      sortOrder: 'desc'
    });

    const rawTxns = Array.isArray(result?.transactions) ? result.transactions : [];
    const safeTransactions = rawTxns.map(t => ({
      type: t.type === 'income' ? 'income' : 'expense',
      category: t.type === 'income' ? '-' : (t.category || 'Expense'),
      source: t.type === 'income' ? (t.source || 'Income') : '',
      description: t.type === 'income' ? 'Income received' : (t.description && t.description !== '-' ? t.description : ''),
      amount: Number(t.amount || 0),
      date: t.date
    }));

    const summary = result?.filteredSummary || {
      totalIncome: 0,
      totalExpense: 0,
      net: 0,
      incomeCount: 0,
      expenseCount: 0,
      totalCount: safeTransactions.length
    };

    const user = await User.findById(req.user.id).select('name').lean();
    const rawFirst = (user?.name || '').trim().split(/\s+/)[0] || '';
    const ownerFirstName = rawFirst
      ? rawFirst.charAt(0).toUpperCase() + rawFirst.slice(1, 30)
      : 'Dhan₹ekha User';

    const ttlMs = EXPIRY_MS_MAP[safeExpiryKey];
    const expiresAt = ttlMs ? new Date(Date.now() + ttlMs) : null;
    const token = crypto.randomBytes(16).toString('base64url');
    const title = buildShareTitle({
      date: safeDate,
      year: safeYear,
      month: safeMonth,
      type: safeType,
      search: safeSearch
    });

    const userNo = await resolveUserNo(req.user.id);
    const doc = await SharedLink.create({
      token,
      userId: req.user.id,
      userNo,
      title,
      ownerFirstName,
      filters: {
        date: safeDate,
        year: safeYear,
        month: safeMonth,
        type: safeType,
        search: safeSearch
      },
      snapshot: {
        summary,
        transactions: safeTransactions,
        truncated: (result?.pagination?.total || safeTransactions.length) > safeTransactions.length
      },
      expiryLabel: safeExpiryKey,
      expiresAt
    });

    res.status(201).json({
      success: true,
      data: {
        token: doc.token,
        path: `/shared.html?token=${encodeURIComponent(doc.token)}`,
        title: doc.title,
        expiryLabel: doc.expiryLabel,
        expiresAt: doc.expiresAt,
        summary: doc.snapshot.summary,
        createdAt: doc.createdAt
      },
      message: 'Share link created successfully.'
    });
  } catch (err) {
    console.error('[Create Share Link Error]', err.message);
    res.status(500).json({ message: err.message || 'Could not create share link.' });
  }
});

// GET /api/share/mine — List logged-in user's shared links (no heavy rows)
router.get('/mine', protect, async (req, res) => {
  try {
    const docs = await SharedLink.find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(100)
      .select('token title filters snapshot.summary expiryLabel expiresAt revoked revokedAt createdAt')
      .lean();

    const items = docs.map(d => ({
      token: d.token,
      path: `/shared.html?token=${encodeURIComponent(d.token)}`,
      title: d.title,
      filters: d.filters,
      summary: d.snapshot?.summary || { totalIncome: 0, totalExpense: 0, net: 0, totalCount: 0 },
      expiryLabel: d.expiryLabel,
      expiresAt: d.expiresAt,
      revoked: Boolean(d.revoked),
      revokedAt: d.revokedAt,
      status: computeStatus(d),
      createdAt: d.createdAt
    }));

    res.status(200).json({ success: true, data: items });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to load shared links.' });
  }
});

// DELETE /api/share/:token — Revoke (or ?purge=true to delete permanently)
router.delete('/:token', protect, async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!token) return res.status(400).json({ message: 'Invalid share token.' });

    if (req.query.purge === 'true') {
      const deleted = await SharedLink.findOneAndDelete({ token, userId: req.user.id }).lean();
      if (!deleted) return res.status(404).json({ message: 'Shared link not found.' });
      return res.status(200).json({ success: true, message: 'Shared link deleted permanently.' });
    }

    const updated = await SharedLink.findOneAndUpdate(
      { token, userId: req.user.id },
      { $set: { revoked: true, revokedAt: new Date() } },
      { new: true }
    ).select('token revoked revokedAt').lean();

    if (!updated) return res.status(404).json({ message: 'Shared link not found.' });
    res.status(200).json({ success: true, data: updated, message: 'Shared link revoked.' });
  } catch (err) {
    res.status(500).json({ message: err.message || 'Failed to revoke shared link.' });
  }
});

// GET /api/share/public/:token — Public read-only view (NO login required)
router.get('/public/:token', publicShareLimiter, async (req, res) => {
  try {
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 10) {
      return res.status(404).json({ message: 'Shared link not found.' });
    }

    const doc = await SharedLink.findOne({ token }).lean();
    if (!doc) {
      return res.status(404).json({ message: 'This shared link does not exist or has expired.' });
    }
    if (doc.revoked) {
      return res.status(410).json({ message: 'This shared link was revoked by its owner.' });
    }
    if (doc.expiresAt && new Date(doc.expiresAt).getTime() <= Date.now()) {
      return res.status(410).json({ message: 'This shared link has expired.' });
    }

    res.status(200).json({
      success: true,
      data: {
        title: doc.title,
        ownerFirstName: doc.ownerFirstName || 'Dhan₹ekha User',
        expiresAt: doc.expiresAt,
        createdAt: doc.createdAt,
        summary: doc.snapshot?.summary || {},
        transactions: doc.snapshot?.transactions || [],
        truncated: Boolean(doc.snapshot?.truncated)
      }
    });
  } catch (err) {
    res.status(500).json({ message: 'Could not load shared statement.' });
  }
});

module.exports = router;
