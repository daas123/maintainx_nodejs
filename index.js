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

// ─── Seeder Route (Demo Data) ───────────────────────────────────────────────
app.get('/api/seed', async (req, res) => {
  try {
    const bcrypt = require('bcryptjs');
    const { User, Society, Flat, UserFlat, MaintenanceBill, Expense, Payment, Notice, Rule, Poll } = require('./models');

    // 1. Clear existing data to avoid duplicate key errors
    await UserFlat.destroy({ where: {}, force: true });
    await Payment.destroy({ where: {}, force: true });
    await MaintenanceBill.destroy({ where: {}, force: true });
    await Expense.destroy({ where: {}, force: true });
    await Notice.destroy({ where: {}, force: true });
    await Rule.destroy({ where: {}, force: true });
    await Poll.destroy({ where: {}, force: true });
    await Flat.destroy({ where: {}, force: true });
    await User.destroy({ where: {}, force: true });
    await Society.destroy({ where: {}, force: true });

    // 2. Create Society
    const society = await Society.create({
      name: 'Sunrise Greens',
      address: 'Plot 45, Sector 12, Dwarka',
      city: 'New Delhi',
      pincode: '110075',
      adminCode: 'SRG12345',
      buildingCode: '575344',
    });

    const hashedPassword = await bcrypt.hash('password123', 12);

    // 3. Create Admin User
    const admin = await User.create({
      name: 'Ravi Kumar',
      email: 'ravi@example.com',
      phone: '9876543210',
      password: hashedPassword,
      role: 'ADMIN',
      societyId: society.id,
    });

    // 4. Create Flats
    const flatA101 = await Flat.create({
      societyId: society.id,
      flatNumber: '101',
      wing: 'A',
      ownerName: 'Saad Vadanagara',
    });

    const flatA102 = await Flat.create({
      societyId: society.id,
      flatNumber: '102',
      wing: 'A',
      ownerName: 'Amit Sharma',
    });

    // 5. Create Resident Users
    const resident1 = await User.create({
      name: 'Saad Vadanagara',
      email: 'saad@example.com',
      phone: '8888888888',
      password: hashedPassword,
      role: 'OWNER',
      societyId: society.id,
      flatId: flatA101.id,
    });

    const resident2 = await User.create({
      name: 'Amit Sharma',
      email: 'amit@example.com',
      phone: '7777777777',
      password: hashedPassword,
      role: 'OWNER',
      societyId: society.id,
      flatId: flatA102.id,
    });

    // 6. Create UserFlat entries (associations)
    // Saad is approved
    await UserFlat.create({
      userId: resident1.id,
      flatId: flatA101.id,
      societyId: society.id,
      role: 'OWNER',
      approvalStatus: 'APPROVED',
    });

    // Amit is pending approval
    await UserFlat.create({
      userId: resident2.id,
      flatId: flatA102.id,
      societyId: society.id,
      role: 'OWNER',
      approvalStatus: 'PENDING',
    });

    // 7. Create Maintenance Bills for Saad
    const bill1 = await MaintenanceBill.create({
      flatId: flatA101.id,
      societyId: society.id,
      month: 10,
      year: 2026,
      baseAmount: 4200.00,
      totalAmount: 4200.00,
      dueDate: new Date('2026-10-15'),
      status: 'PAID',
    });

    const bill2 = await MaintenanceBill.create({
      flatId: flatA101.id,
      societyId: society.id,
      month: 11,
      year: 2026,
      baseAmount: 4500.00,
      totalAmount: 4500.00,
      dueDate: new Date('2026-11-15'),
      status: 'PENDING',
    });

    // 8. Create Payment for paid bill
    await Payment.create({
      billId: bill1.id,
      userId: resident1.id,
      societyId: society.id,
      amount: 4200.00,
      method: 'UPI',
      status: 'SUCCESS',
      transactionId: 'TXN-' + Math.floor(100000 + Math.random() * 900000),
      paidAt: new Date('2026-10-05'),
    });

    // 9. Create society expenses
    await Expense.create({
      societyId: society.id,
      createdById: admin.id,
      category: 'ELECTRICITY',
      amount: 45000.00,
      description: 'Common areas & lift backup power bill',
      month: 10,
      year: 2026,
    });

    await Expense.create({
      societyId: society.id,
      createdById: admin.id,
      category: 'WATER',
      amount: 22000.00,
      description: 'Municipal water supply charges',
      month: 10,
      year: 2026,
    });

    await Expense.create({
      societyId: society.id,
      createdById: admin.id,
      category: 'CLEANING',
      amount: 35000.00,
      description: 'Monthly housekeeping & sanitation contract',
      month: 10,
      year: 2026,
    });

    res.json({
      success: true,
      message: 'Demo database seeded successfully!',
      credentials: {
        admin: { email: 'ravi@example.com', phone: '9876543210', password: 'password123' },
        resident_approved: { email: 'saad@example.com', phone: '8888888888', password: 'password123' },
        resident_pending: { email: 'amit@example.com', phone: '7777777777', password: 'password123' }
      }
    });
  } catch (err) {
    console.error('Seeding error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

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

    // Drop NOT NULL constraints for optional fields in production
    try {
      await sequelize.query('ALTER TABLE users ALTER COLUMN society_id DROP NOT NULL;');
      await sequelize.query('ALTER TABLE users ALTER COLUMN flat_id DROP NOT NULL;');
      await sequelize.query('ALTER TABLE expenses ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN DEFAULT FALSE;');
      await sequelize.query('ALTER TABLE incomes ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN DEFAULT FALSE;');
      await sequelize.query('ALTER TABLE maintenance_bills ADD COLUMN IF NOT EXISTS status_history JSONB DEFAULT \'[]\';');
      console.log('✅ Database constraints and recurring columns verified successfully.');
    } catch (dbErr) {
      console.log('ℹ️ Database constraint alter note:', dbErr.message);
    }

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
