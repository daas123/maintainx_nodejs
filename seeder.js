const bcrypt = require('bcryptjs');
const { User, Society, Flat, UserFlat, MaintenanceBill, Expense, Payment, Notice, Rule, Poll } = require('./models');

const seedDemoDatabase = async (forceClean = false) => {
  try {
    if (forceClean) {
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
    }

    // 1. Ensure Society exists
    let society = await Society.findOne({ where: { buildingCode: '575344' } });
    if (!society) {
      society = await Society.findOne();
    }
    if (!society) {
      society = await Society.create({
        name: 'Sunrise Greens',
        address: 'Plot 45, Sector 12, Dwarka',
        city: 'New Delhi',
        pincode: '110075',
        adminCode: 'SRG12345',
        buildingCode: '575344',
      });
    } else if (!society.buildingCode) {
      await society.update({ buildingCode: '575344' });
    }

    const hashedPassword = await bcrypt.hash('password123', 12);

    // 2. Ensure Admin User exists (9876543210)
    let admin = await User.findOne({ where: { phone: '9876543210' } });
    if (!admin) {
      admin = await User.create({
        name: 'Ravi Kumar',
        email: 'ravi@example.com',
        phone: '9876543210',
        password: hashedPassword,
        role: 'ADMIN',
        societyId: society.id,
      });
    }

    // 3. Ensure Demo Flats exist
    let flatA101 = await Flat.findOne({ where: { societyId: society.id, flatNumber: '101', wing: 'A' } });
    if (!flatA101) {
      flatA101 = await Flat.create({
        societyId: society.id,
        flatNumber: '101',
        wing: 'A',
        ownerName: 'Saad Vadanagara',
        floor: 1,
        type: 'FLAT',
        isActive: true,
      });
    }

    let flatA102 = await Flat.findOne({ where: { societyId: society.id, flatNumber: '102', wing: 'A' } });
    if (!flatA102) {
      flatA102 = await Flat.create({
        societyId: society.id,
        flatNumber: '102',
        wing: 'A',
        ownerName: 'Amit Sharma',
        floor: 1,
        type: 'FLAT',
        isActive: true,
      });
    }

    // 4. Ensure Approved Resident 1 exists (8888888888)
    let resident1 = await User.findOne({ where: { phone: '8888888888' } });
    if (!resident1) {
      resident1 = await User.create({
        name: 'Saad Vadanagara',
        email: 'saad@example.com',
        phone: '8888888888',
        password: hashedPassword,
        role: 'OWNER',
        societyId: society.id,
        flatId: flatA101.id,
      });
    }

    // Ensure UserFlat association for resident1
    let userFlat1 = await UserFlat.findOne({ where: { userId: resident1.id, flatId: flatA101.id } });
    if (!userFlat1) {
      await UserFlat.create({
        userId: resident1.id,
        flatId: flatA101.id,
        societyId: society.id,
        role: 'OWNER',
        approvalStatus: 'APPROVED',
      });
    }

    // 5. Ensure Pending Resident 2 exists (7777777777)
    let resident2 = await User.findOne({ where: { phone: '7777777777' } });
    if (!resident2) {
      resident2 = await User.create({
        name: 'Amit Sharma',
        email: 'amit@example.com',
        phone: '7777777777',
        password: hashedPassword,
        role: 'OWNER',
        societyId: society.id,
        flatId: flatA102.id,
      });
    }

    let userFlat2 = await UserFlat.findOne({ where: { userId: resident2.id, flatId: flatA102.id } });
    if (!userFlat2) {
      await UserFlat.create({
        userId: resident2.id,
        flatId: flatA102.id,
        societyId: society.id,
        role: 'OWNER',
        approvalStatus: 'PENDING',
      });
    }

    // 6. Bills & Payments
    const billCount = await MaintenanceBill.count({ where: { societyId: society.id } });
    if (billCount === 0) {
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

      await MaintenanceBill.create({
        flatId: flatA101.id,
        societyId: society.id,
        month: 11,
        year: 2026,
        baseAmount: 4500.00,
        totalAmount: 4500.00,
        dueDate: new Date('2026-11-15'),
        status: 'PENDING',
      });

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
    }

    // 7. Expenses
    const expenseCount = await Expense.count({ where: { societyId: society.id } });
    if (expenseCount === 0) {
      await Expense.bulkCreate([
        {
          societyId: society.id,
          createdById: admin.id,
          category: 'ELECTRICITY',
          amount: 45000.00,
          description: 'Common areas & lift backup power bill',
          month: 10,
          year: 2026,
        },
        {
          societyId: society.id,
          createdById: admin.id,
          category: 'WATER',
          amount: 22000.00,
          description: 'Municipal water supply charges',
          month: 10,
          year: 2026,
        },
        {
          societyId: society.id,
          createdById: admin.id,
          category: 'CLEANING',
          amount: 35000.00,
          description: 'Monthly housekeeping & sanitation contract',
          month: 10,
          year: 2026,
        },
      ]);
    }

    console.log('✅ Demo database seeded successfully with Admin and Resident accounts.');

    return {
      success: true,
      message: 'Demo database seeded successfully!',
      credentials: {
        admin: { email: 'ravi@example.com', phone: '9876543210', password: 'password123' },
        resident_approved: { email: 'saad@example.com', phone: '8888888888', password: 'password123' },
        resident_pending: { email: 'amit@example.com', phone: '7777777777', password: 'password123' }
      }
    };
  } catch (err) {
    console.error('Seeding error:', err);
    throw err;
  }
};

module.exports = { seedDemoDatabase };
