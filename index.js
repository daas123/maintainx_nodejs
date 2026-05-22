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
app.use('/api/societies', require('./routes/societies'));
app.use('/api/flats',     require('./routes/flats'));
app.use('/api/expenses',  require('./routes/expenses'));
app.use('/api/bills',     require('./routes/bills'));
app.use('/api/payments',  require('./routes/payments'));
app.use('/api/notices',   require('./routes/notices'));
app.use('/api/rules',     require('./routes/rules'));
app.use('/api/help',      require('./routes/help'));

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

    // alter:true safely updates existing tables to match models (dev only)
    // For production, use migrations instead
    await sequelize.sync({ alter: process.env.NODE_ENV === 'development' });
    console.log('✅ All tables synced.');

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
