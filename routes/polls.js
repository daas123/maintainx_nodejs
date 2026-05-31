const router = require('express').Router();
const { getActivePoll, castVote, createPoll } = require('../controllers/pollController');
const { verifyToken } = require('../middleware/auth');

router.get('/active', verifyToken, getActivePoll);
router.post('/:pollId/vote', verifyToken, castVote);
router.post('/create', verifyToken, createPoll);

module.exports = router;
