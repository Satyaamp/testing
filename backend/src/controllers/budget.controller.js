const budgetService = require('../services/budget.service');
const { success } = require('../utils/response.util');

exports.getBudgets = async (req, res) => {
  try {
    const { month, year } = req.query;
    const data = await budgetService.getBudgets(req.user.id, month, year);
    success(res, data, 'Budgets fetched successfully');
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

exports.upsert = async (req, res) => {
  try {
    const data = await budgetService.upsertBudget(req.user.id, req.body);
    success(res, data, data.deleted ? 'Budget removed' : 'Budget saved successfully');
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

exports.bulkUpsert = async (req, res) => {
  try {
    const data = await budgetService.bulkUpsertBudgets(req.user.id, req.body);
    success(res, data, 'Budgets updated successfully');
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

exports.remove = async (req, res) => {
  try {
    const data = await budgetService.deleteBudget(req.user.id, req.params.id);
    success(res, data, 'Budget removed successfully');
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};
