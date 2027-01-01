const service = require('../services/expense.service');
const { sendActivityNotification } = require('../services/notification.service');
const { success } = require('../utils/response.util');
const Expense = require('../models/expense.model'); // 👈 Add this line at the top!
const mongoose = require('mongoose');
const parser = require('../utils/parser.util');

exports.create = async (req, res) => {
  try {
    const expense = await service.createExpense(req.user.id, req.body);
    success(res, expense, 'Expense added successfully');
  } catch (err) {
    console.error("[Create Expense Error]", err.message);
    res.status(err.statusCode || 400).json({ message: err.message });
  }
};

exports.weekly = async (req, res) => {
  try {
    success(res, await service.getWeekly(req.user.id, req.query.startDate, req.query.endDate));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.summary = async (req, res) => {
  try {
    success(res, await service.categorySummary(req.user.id, req.query.startDate, req.query.endDate));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.profileSummary = async (req, res) => {
  try {
    success(res, await service.getProfileSummary(req.user.id), 'Profile summary fetched');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.balance = async (req, res) => {
  try {
    const data = await service.getRemainingBalance(req.user.id);
    success(res, data, 'Balance fetched successfully');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.hierarchyBreakdown = async (req, res) => {
  try {
    const data = await service.getHierarchyBreakdown(req.user.id);
    success(res, data, 'Hierarchy breakdown fetched successfully');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.paginatedTransactions = async (req, res) => {
  try {
    const data = await service.getPaginatedTransactions(req.user.id, req.query);
    success(res, data, 'Paginated transactions fetched successfully');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.monthlySummary = async (req, res) => {
  try {
    const { month, year } = req.query;

    if (!month || !year)
      return res.status(400).json({ message: 'Month and Year required' });

    const data = await service.getMonthlySummary(
      req.user.id,
      month,
      year
    );

    success(res, data, 'Monthly summary fetched');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.delete = async (req, res) => {
  try {
    const data = await service.deleteExpense(
      req.user.id,
      req.params.id
    );
    success(res, data, 'Expense deleted successfully');
  } catch (err) {
    res.status(err.statusCode || 400).json({ message: err.message });
  }
};


exports.update = async (req, res) => {
  try {
    const data = await service.updateExpense(req.user.id, req.params.id, req.body);
    success(res, data, 'Expense updated successfully');
  } catch (err) {
    res.status(err.statusCode || 400).json({ message: err.message });
  }
};

exports.addBulkExpenses = async (req, res) => {
  const expenses = Array.isArray(req.body) ? req.body : [];
  if (expenses.length === 0) {
    return res.status(400).json({ success: false, message: 'No expenses provided to save.' });
  }

  const results = { added: [], failed: [] };

  // Process sequentially to ensure budget is checked against the UPDATED balance after each insertion
  for (const item of expenses) {
    try {
      // service.createExpense handles:
      // 1. Month/Year extraction
      // 2. Budget Validation (Throws error if exceeded)
      // 3. DB Insertion
      const saved = await service.createExpense(req.user.id, {
        ...item,
        source: item.source || 'bulk'
      }, { skipNotify: true });
      results.added.push(saved);
    } catch (error) {
      results.failed.push({
        data: item,
        reason: error.message
      });
    }
  }

  if (results.added.length > 0) {
    const bulkTotal = results.added.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    sendActivityNotification(req.user.id, {
      type: 'expense_bulk',
      count: results.added.length,
      total: Number(bulkTotal.toFixed(2))
    });
  }

  res.json({
    success: true,
    message: `Processed ${expenses.length} items. Added: ${results.added.length}, Failed: ${results.failed.length}`,
    results
  });
};


exports.getAll = async (req, res) => {
  try {
    const expenses = await service.getAllExpenses(req.user.id, req.query.startDate, req.query.endDate);
    success(res, expenses, 'Expenses fetched successfully');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.getByMonthYear = async (req, res) => {
  try {
    const { month, year } = req.query;

    const expenses = await service.getByMonthYear(
      req.user.id,
      month,
      year
    );

    success(res, expenses, "Monthly expenses fetched");
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.yearly = async (req, res) => {
  try {
    const stats = await Expense.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(req.user.id) } },
      {
        $group: {
          _id: { $year: "$date" },
          totalExpense: { $sum: "$amount" }
        }
      },
      { $sort: { _id: 1 } }
    ]);
    success(res, stats, 'Yearly expenses fetched');
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.parseSource = async (req, res) => {
  try {
    let text = req.body.text || '';

    // If an image file is uploaded, perform OCR
    if (req.file) {
      console.log(`[OCR] Processing image receipt (${(req.file.size / 1024).toFixed(1)} KB)...`);
      const ocrText = await parser.extractTextFromImage(req.file.buffer);
      console.log(`[OCR] Extracted text length: ${ocrText?.length || 0}`);
      text = text ? `${text}\n${ocrText}` : (ocrText || '');
    }

    if (!text || !text.trim()) {
      return res.status(400).json({ message: "No readable text detected in receipt. Please ensure the image is clear or type notes manually." });
    }

    // Fetch user categories for smart categorization
    let userCategories = [];
    try {
      const categoryService = require('../services/category.service');
      userCategories = await categoryService.getUserCategoryNames(req.user.id);
    } catch (e) {
      console.warn("Could not fetch user categories for parsing:", e.message);
    }

    // Parse the text into structured data
    const expenses = parser.parseExpenseText(text, userCategories);

    success(res, { expenses, rawText: text }, 'Expenses parsed successfully');
  } catch (error) {
    console.error("[Parse Source Error]:", error);
    res.status(500).json({ message: error.message || 'Failed to process receipt image' });
  }
};

exports.emailStatement = async (req, res) => {
  try {
    const result = await service.emailMonthlyStatement(req.user.id, {
      month: req.body?.month,
      year: req.body?.year,
      pdfBase64: req.body?.pdfBase64
    });
    success(res, result, `${result.monthName} ${result.year} statement & PDF sent to ${result.maskedEmail}.`);
  } catch (err) {
    console.error('[Email Statement Error]', err.message);
    res.status(err.statusCode || 500).json({
      success: false,
      message: err.message || 'Could not send statement email.'
    });
  }
};
