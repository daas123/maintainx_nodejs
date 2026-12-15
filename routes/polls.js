const router = require('express').Router();
const { getActivePoll, castVote, createPoll } = require('../controllers/pollController');
const { verifyToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/roleCheck');

router.get('/active', verifyToken, getActivePoll);
router.post('/:pollId/vote', verifyToken, castVote);
router.post('/create', verifyToken, requireAdmin, createPoll);

module.exports = router;
