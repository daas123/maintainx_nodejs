const { Poll, Vote, User } = require('../models');

/**
 * GET /api/polls/active
 * Retrieves the currently active poll for the logged-in user's active society.
 * Includes user voting status and computed percentage statistics.
 */
const getActivePoll = async (req, res) => {
  try {
    const { societyId, userId } = req.user;

    if (!societyId) {
      return res.status(400).json({ success: false, message: 'Active flat/society context not set.' });
    }

    // Find the latest active poll in this society
    const poll = await Poll.findOne({
      where: { societyId, isActive: true },
      order: [['createdAt', 'DESC']],
    });

    if (!poll) {
      return res.json({ success: true, data: null });
    }

    // Check if the user has already voted on this poll
    const userVote = await Vote.findOne({
      where: { pollId: poll.id, userId },
    });

    // Get all votes cast for this poll
    const allVotes = await Vote.findAll({
      where: { pollId: poll.id },
    });

    const totalVotes = allVotes.length;

    // Initialize counts
    const optionCounts = poll.options.map(() => 0);
    allVotes.forEach(v => {
      if (v.optionIndex >= 0 && v.optionIndex < optionCounts.length) {
        optionCounts[v.optionIndex]++;
      }
    });

    // Format results with votes and percentages
    const results = poll.options.map((opt, index) => {
      const votes = optionCounts[index];
      const percentage = totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;
      return {
        option: opt,
        votes,
        percentage,
      };
    });

    res.json({
      success: true,
      data: {
        id: poll.id,
        question: poll.question,
        options: poll.options,
        hasVoted: !!userVote,
        userVotedIndex: userVote ? userVote.optionIndex : null,
        totalVotes,
        results,
      },
    });
  } catch (err) {
    console.error('GetActivePoll error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/polls/:pollId/vote
 * Casts a vote for the logged-in user on the specified active poll.
 * Updates and returns the new results in real-time.
 */
const castVote = async (req, res) => {
  try {
    const { userId, societyId } = req.user;
    const { pollId } = req.params;
    const { optionIndex } = req.body;

    if (optionIndex === undefined || optionIndex === null) {
      return res.status(400).json({ success: false, message: 'optionIndex is required.' });
    }

    // 1. Fetch active poll and verify matching society
    const poll = await Poll.findOne({
      where: { id: pollId, isActive: true },
    });

    if (!poll) {
      return res.status(404).json({ success: false, message: 'Active poll not found.' });
    }

    if (poll.societyId !== societyId) {
      return res.status(403).json({ success: false, message: 'You do not belong to the building for this poll.' });
    }

    // 2. Validate option index bounds
    const idx = parseInt(optionIndex, 10);
    if (isNaN(idx) || idx < 0 || idx >= poll.options.length) {
      return res.status(400).json({ success: false, message: 'Invalid optionIndex.' });
    }

    // 3. Prevent double voting
    const existingVote = await Vote.findOne({
      where: { pollId: poll.id, userId },
    });

    if (existingVote) {
      return res.status(400).json({ success: false, message: 'You have already voted on this poll.' });
    }

    // 4. Create vote
    await Vote.create({
      pollId: poll.id,
      userId,
      optionIndex: idx,
    });

    // 5. Re-calculate statistics for real-time response
    const allVotes = await Vote.findAll({
      where: { pollId: poll.id },
    });

    const totalVotes = allVotes.length;
    const optionCounts = poll.options.map(() => 0);
    allVotes.forEach(v => {
      if (v.optionIndex >= 0 && v.optionIndex < optionCounts.length) {
        optionCounts[v.optionIndex]++;
      }
    });

    const results = poll.options.map((opt, index) => {
      const votes = optionCounts[index];
      const percentage = totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;
      return {
        option: opt,
        votes,
        percentage,
      };
    });

    res.status(201).json({
      success: true,
      message: 'Vote cast successfully!',
      data: {
        id: poll.id,
        question: poll.question,
        options: poll.options,
        hasVoted: true,
        userVotedIndex: idx,
        totalVotes,
        results,
      },
    });
  } catch (err) {
    console.error('CastVote error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

/**
 * POST /api/polls/create
 * Administrative/testing route to create custom polls.
 */
const createPoll = async (req, res) => {
  try {
    const { question, options } = req.body;
    const societyId = req.body.societyId || req.user?.societyId;

    if (!question || !options || !societyId) {
      return res.status(400).json({ success: false, message: 'question, options, and societyId are required.' });
    }

    if (!Array.isArray(options) || options.length < 2) {
      return res.status(400).json({ success: false, message: 'options must be an array of at least 2 strings.' });
    }

    // Set any prior active polls in that society to inactive
    await Poll.update({ isActive: false }, { where: { societyId, isActive: true } });

    const poll = await Poll.create({
      societyId,
      question,
      options,
      isActive: true,
    });

    res.status(201).json({ success: true, message: 'New poll created successfully.', data: poll });
  } catch (err) {
    console.error('CreatePoll error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getActivePoll,
  castVote,
  createPoll,
};
