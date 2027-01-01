const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/expense.controller');
const auth = require('../middleware/auth.middleware');
const upload = require('../middleware/upload.middleware');
const uploadAttachment = require('../middleware/uploadAttachment');
const cloudinary = require('../config/cloudinary');
const ExpAttachment = require('../models/expAttachment.model');
const Expense = require('../models/expense.model');
const { getNextAttNo } = require('../utils/attNo.util');
const { resolveUserNo } = require('../utils/userNo.util');
const { extractMonthYear } = require('../utils/date.util');

// Upload receipt/bill attachment (Camera / Gallery) -> returns { attNo, url }
router.post('/attachment', auth, uploadAttachment.single('file'), async (req, res) => {
  try {
    if (!req.file || !req.file.path) {
      return res.status(400).json({ success: false, message: 'No image file provided.' });
    }
    const rawDate = req.body?.date || new Date().toISOString().slice(0, 10);
    const { month, year } = extractMonthYear(rawDate);
    let dayNum;
    if (/^\d{4}-\d{2}-\d{2}/.test(String(rawDate))) {
      dayNum = parseInt(String(rawDate).slice(8, 10), 10);
    } else {
      const parsedDate = new Date(rawDate);
      const safeDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
      dayNum = Number(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric' }).format(safeDate));
    }

    const [attNo, userNo] = await Promise.all([
      getNextAttNo(),
      resolveUserNo(req.user.id)
    ]);

    const att = await ExpAttachment.create({
      attNo,
      userNo,
      userId: req.user.id,
      day: dayNum,
      month,
      year,
      url: req.file.path,
      publicId: req.file.filename || null
    });

    res.status(201).json({
      success: true,
      data: {
        attNo: att.attNo,
        userNo: att.userNo,
        day: att.day,
        month: att.month,
        year: att.year,
        url: att.url
      },
      message: 'Attachment uploaded.'
    });
  } catch (err) {
    console.error('[Upload Attachment Error]', err.message);
    res.status(500).json({ success: false, message: err.message || 'Attachment upload failed.' });
  }
});

// Fetch attachment metadata (owner-only)
router.get('/attachment/:attNo', auth, async (req, res) => {
  try {
    const attNo = parseInt(req.params.attNo, 10);
    if (!Number.isInteger(attNo) || attNo <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid attachment number.' });
    }
    const att = await ExpAttachment.findOne({ attNo, userId: req.user.id })
      .select('attNo userNo day month year url createdAt')
      .lean();
    if (!att) {
      return res.status(404).json({ success: false, message: 'Attachment not found.' });
    }
    res.status(200).json({ success: true, data: att });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Could not load attachment.' });
  }
});

// Delete attachment + Cloudinary asset (owner-only)
router.delete('/attachment/:attNo', auth, async (req, res) => {
  try {
    const attNo = parseInt(req.params.attNo, 10);
    if (!Number.isInteger(attNo) || attNo <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid attachment number.' });
    }
    const deleted = await ExpAttachment.findOneAndDelete({ attNo, userId: req.user.id }).lean();
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Attachment not found.' });
    }
    await Expense.updateMany({ userId: req.user.id, attNo }, { $set: { attNo: null } });
    if (deleted.publicId) {
      cloudinary.uploader.destroy(deleted.publicId).catch(err => {
        console.warn('[Cloudinary Attachment Delete]', err.message);
      });
    }
    res.status(200).json({ success: true, message: 'Attachment removed.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || 'Could not delete attachment.' });
  }
});

router.post('/', auth, ctrl.create);
router.get('/', auth, ctrl.getAll);

router.post('/bulk',auth , ctrl.addBulkExpenses);
// New Route for OCR/Text Parsing (accepts 'image' file or 'text' field)
router.post('/parse', auth, upload.single('image'), ctrl.parseSource);

router.get('/weekly', auth, ctrl.weekly);
router.get('/summary/category', auth, ctrl.summary);
router.get('/summary/profile', auth, ctrl.profileSummary);
router.get('/balance', auth, ctrl.balance);
router.get('/summary/monthly', auth, ctrl.monthlySummary);
router.post('/email-statement', express.json({ limit: '20mb' }), auth, ctrl.emailStatement);
router.get('/breakdown/hierarchy', auth, ctrl.hierarchyBreakdown);
router.get('/transactions/paginated', auth, ctrl.paginatedTransactions);
router.get('/yearly', auth, ctrl.yearly);
router.delete('/:id', auth, ctrl.delete);
router.put('/:id', auth, ctrl.update);
router.get('/month', auth, ctrl.getByMonthYear);



module.exports = router;
