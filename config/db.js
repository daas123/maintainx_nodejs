const { Sequelize } = require('sequelize');

const isProductionOrNeon =
  process.env.NODE_ENV === 'production' ||
  (process.env.DATABASE_URL &&
    (process.env.DATABASE_URL.includes('neon.tech') ||
      process.env.DATABASE_URL.includes('sslmode=require')));

const sequelize = new Sequelize(process.env.DATABASE_URL, {
  dialect: 'postgres',
  logging: false, // set to console.log to see raw SQL queries
  dialectOptions: {
    ssl: isProductionOrNeon
      ? { require: true, rejectUnauthorized: false }
      : false,
  },
  pool: { max: 10, min: 0, acquire: 30000, idle: 10000 },
});

module.exports = sequelize;
