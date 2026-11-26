const router = require('express').Router();
const { generateBills, listBills, myBills, getBill, updateBillStatus, adjustBill } = require('../controllers/billController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.use(verifyToken);

router.post('/generate', requireAdmin, generateBills);
router.get('/my', myBills);                         // Owner: own bills (must come before /:id)
router.get('/', requireAdmin, listBills);
router.get('/:id', getBill);
router.patch('/:id/status', requireAdmin, updateBillStatus);
router.patch('/:id/adjust', requireAdmin, adjustBill);

module.exports = router;
