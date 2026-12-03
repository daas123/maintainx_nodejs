const assert = require('assert');

const API_BASE = 'http://localhost:3000/api/super-admin';

async function runTests() {
  console.log('🚀 Running Super Admin API Integration Tests...\n');

  // 1. Super Admin Login
  console.log('Test 1: Super Admin Login');
  const loginRes = await fetch(`${API_BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'superadmin@maintainx.com',
      password: 'SuperAdmin@2026',
    }),
  });
  assert.strictEqual(loginRes.status, 200, 'Super admin login failed');
  const loginData = await loginRes.json();
  assert.strictEqual(loginData.success, true);
  assert.strictEqual(loginData.admin.role, 'SUPER_ADMIN');
  const superAdminToken = loginData.token;
  console.log('✅ Super Admin login succeeded. Role: SUPER_ADMIN\n');

  // 2. Staff Login (Ensure restricted permissions)
  console.log('Test 2: Staff Login (Restricted Employee)');
  // Reset staff permissions to ensure test idempotency across runs
  const staff = await fetch(`${API_BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'staff@maintainx.com', password: 'Staff@2026' }),
  }).then(r => r.json());
  if (staff.admin) {
    await fetch(`${API_BASE}/staff/${staff.admin.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify({
        permissions: ['MANAGE_BUILDINGS', 'MANAGE_FLATS', 'MANAGE_RESIDENTS', 'VIEW_FINANCIALS', 'VIEW_AUDIT_LOGS'],
      }),
    });
  }

  const staffLoginRes = await fetch(`${API_BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'staff@maintainx.com',
      password: 'Staff@2026',
    }),
  });
  assert.strictEqual(staffLoginRes.status, 200, 'Staff login failed');
  const staffData = await staffLoginRes.json();
  assert.strictEqual(staffData.admin.role, 'SUPPORT_STAFF');
  assert.strictEqual(
    staffData.admin.permissions.includes('OVERRIDE_MAINTENANCE'),
    false,
    'Staff should NOT have OVERRIDE_MAINTENANCE permission by default'
  );
  const staffToken = staffData.token;
  console.log('✅ Staff login succeeded. Role: SUPPORT_STAFF (No OVERRIDE_MAINTENANCE)\n');

  // 3. Platform Overview
  console.log('Test 3: Platform Overview');
  const overviewRes = await fetch(`${API_BASE}/overview`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.strictEqual(overviewRes.status, 200);
  const overviewData = await overviewRes.json();
  assert.strictEqual(overviewData.success, true);
  console.log(`✅ Platform Metrics: Societies=${overviewData.metrics.totalSocieties}, Flats=${overviewData.metrics.totalFlats}, Users=${overviewData.metrics.totalUsers}\n`);

  // 4. Onboard Building with Bulk Flat Generation
  console.log('Test 4: Onboard Building with Automated Flat Provisioning');
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const buildingPayload = {
    name: `Skyline Towers ${randomSuffix}`,
    address: '45 Palm Avenue, Worli',
    city: 'Mumbai',
    pincode: '400018',
    adminCode: 'ADMIN789',
    wings: ['A', 'B'],
    floorsPerWing: 3,
    flatsPerFloor: 2, // 2 wings * 3 floors * 2 flats = 12 flats generated automatically!
    numberingFormat: 'FLOOR_BASED', // 101, 102, 201, 202, 301, 302
    flatType: 'FLAT',
    maxAccounts: 5,
  };

  const onboardRes = await fetch(`${API_BASE}/societies/onboard`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${superAdminToken}`,
    },
    body: JSON.stringify(buildingPayload),
  });
  assert.strictEqual(onboardRes.status, 201, 'Onboard building failed');
  const onboardData = await onboardRes.json();
  assert.strictEqual(onboardData.success, true);
  assert.strictEqual(onboardData.totalFlatsCreated, 12, 'Expected 12 flats to be generated');
  const newSocietyId = onboardData.society.id;
  console.log(`✅ Society "${onboardData.society.name}" onboarded with ${onboardData.totalFlatsCreated} flats (ID: ${newSocietyId}, Code: ${onboardData.society.buildingCode})\n`);

  // 5. Inspect Flats for Onboarded Society
  console.log('Test 5: Inspect Flats for Onboarded Society');
  const flatsRes = await fetch(`${API_BASE}/societies/${newSocietyId}/flats`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.strictEqual(flatsRes.status, 200);
  const flatsData = await flatsRes.json();
  assert.strictEqual(flatsData.flats.length, 12);
  const firstFlat = flatsData.flats[0];
  console.log(`✅ Flats verified: Wing ${firstFlat.wing}, Flat ${firstFlat.flatNumber}, Type ${firstFlat.type}\n`);

  // 6. Test Granular RBAC: Staff without OVERRIDE_MAINTENANCE tries to override bill -> 403 Forbidden!
  console.log('Test 6: Granular RBAC Enforcement (Staff without OVERRIDE_MAINTENANCE)');
  // Pick an existing bill from society 1
  const billsRes = await fetch(`${API_BASE}/societies/1/bills`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  const billsData = await billsRes.json();
  if (billsData.bills && billsData.bills.length > 0) {
    const targetBill = billsData.bills[0];
    const staffOverrideRes = await fetch(`${API_BASE}/bills/${targetBill.id}/override`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffToken}`,
      },
      body: JSON.stringify({
        amount: 2500,
        reason: 'Staff attempted unauthorized discount',
      }),
    });
    assert.strictEqual(staffOverrideRes.status, 403, 'Staff should be forbidden from overriding bills');
    const staffOverrideData = await staffOverrideRes.json();
    console.log(`✅ RBAC successfully blocked staff with 403: "${staffOverrideData.message}"\n`);

    // 7. Super Admin performs the override -> succeeds and writes audit log
    console.log('Test 7: Super Admin Overrides Bill with Mandatory Reason');
    const adminOverrideRes = await fetch(`${API_BASE}/bills/${targetBill.id}/override`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify({
        amount: 3200,
        status: 'PAID',
        reason: 'Resident paid via Cheque #492819 directly to Super Admin desk',
      }),
    });
    assert.strictEqual(adminOverrideRes.status, 200, 'Super admin override should succeed');
    const adminOverrideData = await adminOverrideRes.json();
    assert.strictEqual(adminOverrideData.success, true);
    console.log(`✅ Super Admin override succeeded. New status: ${adminOverrideData.bill.status}, Amount: ₹${adminOverrideData.bill.totalAmount}\n`);
  }

  // 8. Test Audit Logs
  console.log('Test 8: Verify Audit Logs');
  const auditRes = await fetch(`${API_BASE}/audit-logs`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.strictEqual(auditRes.status, 200);
  const auditData = await auditRes.json();
  assert.ok(auditData.auditLogs.length > 0, 'Expected audit logs to be recorded');
  const latestLog = auditData.auditLogs[0];
  console.log(`✅ Latest Audit Log: Action=${latestLog.action}, Admin=${latestLog.adminEmail}, Reason="${latestLog.reason}"\n`);

  // 9. Grant Permission to Staff Dynamically
  console.log('Test 9: Dynamically Grant OVERRIDE_MAINTENANCE to Staff');
  const updateStaffRes = await fetch(`${API_BASE}/staff/${staffData.admin.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${superAdminToken}`,
    },
    body: JSON.stringify({
      permissions: [
        'MANAGE_BUILDINGS',
        'MANAGE_FLATS',
        'MANAGE_RESIDENTS',
        'VIEW_FINANCIALS',
        'OVERRIDE_MAINTENANCE', // Super Admin explicitly grants access!
        'VIEW_AUDIT_LOGS',
      ],
    }),
  });
  assert.strictEqual(updateStaffRes.status, 200);
  const updateStaffData = await updateStaffRes.json();
  assert.ok(
    updateStaffData.staff.permissions.includes('OVERRIDE_MAINTENANCE'),
    'Staff should now have OVERRIDE_MAINTENANCE'
  );
  console.log('✅ Super Admin granted OVERRIDE_MAINTENANCE permission to staff successfully!\n');

  console.log('🎉 ALL SUPER ADMIN BACKEND INTEGRATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
