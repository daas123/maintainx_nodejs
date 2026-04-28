const router = require('express').Router();
const { payBill, myPayments, listPayments, getReport } = require('../controllers/paymentController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.use(verifyToken);

router.post('/', payBill);
router.get('/my', myPayments);                  // Owner: own payment history (must come before /report)
router.get('/report', requireAdmin, getReport);
router.get('/', requireAdmin, listPayments);

module.exports = router;
