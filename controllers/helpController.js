const { Faq } = require('../models');

// Default FAQs to seed if the database table is empty
const defaultFaqs = [
  {
    question: 'Where can I find my 6-digit building code?',
    answer: 'Your building code is typically provided by your society manager or secretary. You can also find it on your printed monthly maintenance bill.',
    order: 1,
  },
  {
    question: 'How do I pay my maintenance dues?',
    answer: 'Once you log in, navigate to the Home tab and click on the "Pay Now" button on the top summary card. You can pay via UPI, Credit Card, or Net Banking.',
    order: 2,
  },
  {
    question: 'Can I raise a ticket for my personal flat?',
    answer: 'Yes, you can raise maintenance tickets for plumbing, electrical, or other issues directly from the app. Charges may apply depending on your society\'s policy.',
    order: 3,
  },
];

const getHelpData = async (req, res) => {
  try {
    // 1. Fetch FAQs from database
    let faqs = await Faq.findAll({
      order: [['order', 'ASC'], ['id', 'ASC']],
    });

    // 2. If table is empty, auto-seed and refetch
    if (faqs.length === 0) {
      console.log('Faq table is empty. Auto-seeding default FAQs...');
      await Faq.bulkCreate(defaultFaqs);
      faqs = await Faq.findAll({
        order: [['order', 'ASC'], ['id', 'ASC']],
      });
    }

    // 3. Return support contacts and FAQs
    res.json({
      success: true,
      data: {
        contacts: {
          phone: '+91 9876543210',
          email: 'support@maintainx.in',
        },
        faqs,
      },
    });
  } catch (err) {
    console.error('getHelpData error:', err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};

module.exports = {
  getHelpData,
};
