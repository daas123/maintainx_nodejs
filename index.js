require('dotenv').config();

const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const { sequelize } = require('./models');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Global Middleware ────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    app: 'MaintainX API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth',      require('./routes/auth'));
app.use('/api/admin',     require('./routes/admin'));
app.use('/api/societies', require('./routes/societies'));
app.use('/api/flats',     require('./routes/flats'));
app.use('/api/expenses',  require('./routes/expenses'));
app.use('/api/bills',     require('./routes/bills'));
app.use('/api/payments',  require('./routes/payments'));
app.use('/api/notices',   require('./routes/notices'));
app.use('/api/rules',     require('./routes/rules'));
app.use('/api/help',      require('./routes/help'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/polls',     require('./routes/polls'));

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route ${req.method} ${req.path} not found.` });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    message: 'Something went wrong.',
    ...(process.env.NODE_ENV === 'development' && { error: err.message }),
  });
});

// ─── Connect DB → Sync Tables → Start Server ──────────────────────────────────
const start = async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ PostgreSQL connected.');

    // alter:true safely updates existing tables to match models
    await sequelize.sync({ alter: true });
    console.log('✅ All tables synced.');

    // Auto-migrate existing users to have UserFlat entries
    const { User, UserFlat, Society, Poll } = require('./models');
    const { Op } = require('sequelize');

    // Ensure all existing societies have a unique buildingCode
    const existingSocieties = await Society.findAll();
    for (const s of existingSocieties) {
      if (!s.buildingCode) {
        let code;
        let isUnique = false;
        while (!isUnique) {
          code = String(100000 + Math.floor(Math.random() * 900000));
          const duplicate = await Society.findOne({ where: { buildingCode: code } });
          if (!duplicate) {
            isUnique = true;
          }
        }
        await s.update({ buildingCode: code });
        console.log(`✅ Generated buildingCode ${code} for Society: ${s.name}`);
      }
    }
    const existingUsersWithFlats = await User.findAll({
      where: {
        flatId: { [Op.ne]: null }
      }
    });
    for (const u of existingUsersWithFlats) {
      await UserFlat.findOrCreate({
        where: { userId: u.id, flatId: u.flatId },
        defaults: {
          societyId: u.societyId,
          role: u.role === 'ADMIN' ? 'OWNER' : u.role
        }
      });
    }
    console.log('✅ Existing user-flat relationships auto-migrated successfully.');

    // Auto-seed default active polls for each society
    const societies = await Society.findAll();
    for (const s of societies) {
      const pollCount = await Poll.count({ where: { societyId: s.id } });
      if (pollCount === 0) {
        let question = 'Should we install solar panels on the roof of Wing A & B?';
        let options = ['Yes, go green', 'No, too expensive', 'Undecided'];

        if (s.name.includes('Residenta')) {
          question = 'Should we upgrade the Clubhouse gym equipment?';
          options = ['Yes, definitely', 'No, too expensive', 'Undecided'];
        } else if (s.name.includes('Green Valley')) {
          question = 'Should we extend the children pool timing to 10 PM?';
          options = ['Yes, extend hours', 'No, safety hazard', 'Neutral'];
        } else if (s.name.includes('Sunrise')) {
          question = 'Should we install dynamic EV Chargers in all parking bays?';
          options = ['Yes, urgently', 'No, not required yet', 'Undecided'];
        }

        await Poll.create({
          societyId: s.id,
          question,
          options,
          isActive: true
        });
      }
    }
    console.log('✅ Active polls auto-seeded for all societies.');

    app.listen(PORT, () => {
      console.log(`\n🚀 MaintainX API running at http://localhost:${PORT}`);
      console.log(`📦 Environment : ${process.env.NODE_ENV || 'development'}\n`);
    });
  } catch (err) {
    console.error('❌ Startup failed:', err.message);
    process.exit(1);
  }
};

start();
