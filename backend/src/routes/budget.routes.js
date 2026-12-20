const router = require('express').Router();
const ctrl = require('../controllers/budget.controller');
const auth = require('../middleware/auth.middleware');

router.get('/', auth, ctrl.getBudgets);
router.put('/', auth, ctrl.upsert);
router.put('/bulk', auth, ctrl.bulkUpsert);
router.delete('/:id', auth, ctrl.remove);

module.exports = router;
