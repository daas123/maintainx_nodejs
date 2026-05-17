const { Client } = require('pg');

async function testConnection(user, password) {
  const client = new Client({
    host: 'localhost',
    port: 5432,
    user: user,
    password: password,
    database: 'postgres' // Try connecting to default db first
  });
  try {
    await client.connect();
    console.log(`✅ Success with user: ${user}, password: ${password}`);
    await client.end();
    return true;
  } catch (err) {
    console.log(`❌ Failed with user: ${user}, password: ${password} - ${err.message}`);
    return false;
  }
}

async function run() {
  const combinations = [
    { user: 'postgres', password: 'password' },
    { user: 'postgres', password: '12345678' },
    { user: 'postgres', password: 'daas' },
    { user: 'postgres', password: undefined },
    { user: 'saadv', password: undefined },
    { user: 'saadv', password: 'password' },
    { user: 'saadv', password: '12345678' }
  ];

  for (const combo of combinations) {
    await testConnection(combo.user, combo.password);
  }
}

run();
