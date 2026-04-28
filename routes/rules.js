const router = require('express').Router();
const { createRule, listRules, updateRule, deleteRule } = require('../controllers/ruleController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.use(verifyToken);

router.post('/', requireAdmin, createRule);
router.get('/', listRules);
router.put('/:id', requireAdmin, updateRule);
router.delete('/:id', requireAdmin, deleteRule);

module.exports = router;
