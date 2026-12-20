const demoService = require('../services/demo.service');
const { success } = require('../utils/response.util');

exports.getDemo = async (req, res) => {
  try {
    const data = await demoService.getDemoData();
    success(res, data, 'Demo data fetched successfully');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.regenerateDemo = async (req, res) => {
  try {
    const data = await demoService.regenerateDemoData();
    success(res, data, 'Demo data regenerated successfully');
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
