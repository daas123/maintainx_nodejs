const baseUrl = 'https://maintainx-nodejs.onrender.com/api';

async function testApi() {
  console.log('--- 1. Testing Health Check ---');
  try {
    const health = await fetch('https://maintainx-nodejs.onrender.com/');
    const healthData = await health.json();
    console.log('Health check response:', healthData);
  } catch (err) {
    console.error('Health check failed:', err.message);
  }

  console.log('\n--- 2. Testing Create Society ---');
  let societyId, adminCode;
  try {
    const res = await fetch(`${baseUrl}/societies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Deployed Building',
        address: '123 Cloud Street',
        city: 'Mumbai',
        pincode: '400001',
        wings: [
          {
            name: 'A',
            flats: ['101', '102'],
            shops: ['S1']
          }
        ]
      })
    });
    const data = await res.json();
    console.log('Create society response:', data);
    
    if (data.success) {
      societyId = data.data.society.id;
      adminCode = data.data.adminCode;
    }
  } catch (err) {
    console.error('Create society failed:', err.message);
  }

  if (societyId && adminCode) {
    console.log('\n--- 3. Testing Admin Registration ---');
    try {
      const res = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Cloud Admin',
          email: `admin${Date.now()}@test.com`,
          password: 'securepassword',
          societyId: societyId,
          role: 'ADMIN',
          adminCode: adminCode
        })
      });
      const data = await res.json();
      console.log('Register admin response:', data);
    } catch (err) {
      console.error('Register failed:', err.message);
    }
  }
}

testApi();
