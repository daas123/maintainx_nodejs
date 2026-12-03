const assert = require('assert');

const API_BASE = 'http://localhost:3000/api/super-admin';

async function runTest() {
  console.log('🚀 Testing Flexible Multi-Wing & Custom Maintenance Architecture...\n');

  // 1. Login as Master Super Admin
  const loginRes = await fetch(`${API_BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'superadmin@maintainx.com', password: 'SuperAdmin@2026' }),
  });
  assert.strictEqual(loginRes.status, 200);
  const { token } = await loginRes.json();
  console.log('✅ Super Admin authenticated.\n');

  // 2. Onboard Building with Multi-Wing Architecture
  // Wing A: 4 floors x 2 flats = 8
  // Wing B: 6 floors x 3 flats = 18 (Floor 1 has commercial shops)
  // Wing C: 8 floors x 5 flats = 40 (Floor 8 has penthouses & Flat 801 is exempt!)
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  console.log(`Test: Onboarding "Grand Arch Complex ${randomSuffix}"`);

  // Build customFlats matching user's exact prompt
  const customFlats = [];

  // Wing A: 4 floors x 2 flats
  for (let fl = 1; fl <= 4; fl++) {
    for (let u = 1; u <= 2; u++) {
      customFlats.push({
        wing: 'A',
        floor: fl,
        flatNumber: `${fl}0${u}`,
        type: 'FLAT',
        maintenanceAmount: 2500,
        isMaintenanceExempt: false,
      });
    }
  }

  // Wing B: 6 floors x 3 flats (Floor 1 is Commercial Shops @ ₹5,500/mo)
  for (let fl = 1; fl <= 6; fl++) {
    for (let u = 1; u <= 3; u++) {
      const isShop = fl === 1;
      customFlats.push({
        wing: 'B',
        floor: fl,
        flatNumber: isShop ? `G-0${u}` : `${fl}0${u}`,
        type: isShop ? 'SHOP' : 'FLAT',
        maintenanceAmount: isShop ? 5500 : 3000,
        isMaintenanceExempt: false,
        maintenanceNotes: isShop ? 'Ground Floor Commercial Shop' : undefined,
      });
    }
  }

  // Wing C: 8 floors x 5 flats (Floor 8 Flat 801 is EXEMPT @ ₹0/mo, Flat 802 is PENTHOUSE @ ₹7,500/mo)
  for (let fl = 1; fl <= 8; fl++) {
    for (let u = 1; u <= 5; u++) {
      const isPenthouse = fl === 8;
      const isExempt = fl === 8 && u === 1; // 801 has maintenance exemption!
      customFlats.push({
        wing: 'C',
        floor: fl,
        flatNumber: `${fl}0${u}`,
        type: isPenthouse ? 'PENTHOUSE' : 'FLAT',
        maintenanceAmount: isExempt ? 0 : isPenthouse ? 7500 : 3500,
        isMaintenanceExempt: isExempt,
        maintenanceNotes: isExempt ? '8th Floor Builder / Society Office Waiver' : isPenthouse ? 'Penthouse Terrace Premium' : undefined,
      });
    }
  }

  // Total = 8 + 18 + 40 = 66 units!
  assert.strictEqual(customFlats.length, 66);

  const onboardRes = await fetch(`${API_BASE}/societies/onboard`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      name: `Grand Arch Complex ${randomSuffix}`,
      address: 'Sector 25, Central Boulevard',
      city: 'Navi Mumbai',
      pincode: '410210',
      adminCode: 'ARCH999',
      defaultMaintenanceAmount: 3000,
      wings: ['A', 'B', 'C'],
      customFlats,
    }),
  });

  assert.strictEqual(onboardRes.status, 201);
  const onboardData = await onboardRes.json();
  assert.strictEqual(onboardData.totalFlatsCreated, 66);
  const societyId = onboardData.society.id;
  console.log(`✅ Onboarded "${onboardData.society.name}" with 66 custom units across Wings A, B, C!\n`);

  // 3. Inspect Created Flats & Verify Custom Maintenance Settings
  console.log('Test: Inspecting Flats in Neon Database...');
  const flatsRes = await fetch(`${API_BASE}/societies/${societyId}/flats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const { flats } = await flatsRes.json();
  assert.strictEqual(flats.length, 66);

  // Check Wing A flat
  const flatA101 = flats.find((f) => f.wing === 'A' && f.flatNumber === '101');
  assert.ok(flatA101);
  assert.strictEqual(parseFloat(flatA101.maintenanceAmount), 2500);
  assert.strictEqual(flatA101.isMaintenanceExempt, false);
  console.log(`✅ Wing A Flat 101 verified: Type=${flatA101.type}, Fee=₹${flatA101.maintenanceAmount}`);

  // Check Wing B commercial shop
  const shopBG01 = flats.find((f) => f.wing === 'B' && f.flatNumber === 'G-01');
  assert.ok(shopBG01);
  assert.strictEqual(shopBG01.type, 'SHOP');
  assert.strictEqual(parseFloat(shopBG01.maintenanceAmount), 5500);
  console.log(`✅ Wing B Commercial Shop G-01 verified: Type=SHOP, Fee=₹${shopBG01.maintenanceAmount}`);

  // Check Wing C Exempt Flat (801)
  const flatC801 = flats.find((f) => f.wing === 'C' && f.flatNumber === '801');
  assert.ok(flatC801);
  assert.strictEqual(flatC801.isMaintenanceExempt, true);
  assert.strictEqual(parseFloat(flatC801.maintenanceAmount), 0);
  console.log(`✅ Wing C Flat 801 EXEMPTION verified: Exempt=true, Fee=₹0 (${flatC801.maintenanceNotes})`);

  // Check Wing C Penthouse (802)
  const flatC802 = flats.find((f) => f.wing === 'C' && f.flatNumber === '802');
  assert.ok(flatC802);
  assert.strictEqual(flatC802.type, 'PENTHOUSE');
  assert.strictEqual(parseFloat(flatC802.maintenanceAmount), 7500);
  console.log(`✅ Wing C Penthouse 802 verified: Type=PENTHOUSE, Fee=₹${flatC802.maintenanceAmount}\n`);

  // 4. Test Updating Flat Settings Dynamically from Web
  console.log('Test: Dynamically Updating Flat Settings (Super Admin Discrepancy Fix)...');
  const updateRes = await fetch(`${API_BASE}/flats/${flatA101.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      type: 'SHOP', // Converted A-101 into Ground Floor Shop
      maintenanceAmount: 6000,
      maintenanceNotes: 'Converted residential unit to dental clinic shop',
      reason: 'Super admin approved commercial conversion',
    }),
  });
  assert.strictEqual(updateRes.status, 200);
  const updateData = await updateRes.json();
  assert.strictEqual(updateData.flat.type, 'SHOP');
  assert.strictEqual(parseFloat(updateData.flat.maintenanceAmount), 6000);
  console.log(`✅ Flat A-101 successfully converted to SHOP with Fee=₹6000!\n`);

  console.log('🎉 ALL ARCHITECTURAL BLUEPRINT & CUSTOM MAINTENANCE TESTS PASSED!');
}

runTest().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
