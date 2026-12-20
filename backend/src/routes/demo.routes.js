const router = require('express').Router();
const ctrl = require('../controllers/demo.controller');
const auth = require('../middleware/auth.middleware');

router.get('/', auth, ctrl.getDemo);
router.post('/regenerate', auth, ctrl.regenerateDemo);

module.exports = router;
