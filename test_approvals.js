const baseUrl = 'http://localhost:3000/api';

async function runApprovalIntegrationTests() {
  console.log('🚀 STARTING FIRST-TIME USER JOIN & ADMIN APPROVAL FLOW INTEGRATION TESTS...\n');

  const randomSuffix = Math.floor(Math.random() * 100000);
  const testEmail = `newuser_${randomSuffix}@maintainx.com`;
  const testPassword = 'password123';

  let userToken = '';
  let adminToken = '';
  let societyId = 18; // Residenta's active society id or we will find it from database
  let buildingCode = '';
  let adminCode = '';
  let userFlatMappingId = '';

  // 1. Get buildingCode of Residenta (societyId = 18 or let's create a new one to be fully robust)
  console.log('[1] Fetching or creating test society...');
  try {
    const numericBuildingCode = String(100000 + Math.floor(Math.random() * 900000));
    const res = await fetch(`${baseUrl}/societies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `Test Society ${randomSuffix}`,
        address: '404 Test Road',
        city: 'Mumbai',
        pincode: '400001',
        buildingCode: numericBuildingCode,
        wings: [
          {
            name: 'A',
            flats: ['101', '102']
          }
        ]
      })
    });
    const data = await res.json();
    if (data.success) {
      societyId = data.data.society.id;
      buildingCode = data.data.society.buildingCode;
      adminCode = data.data.adminCode;
      console.log(`   - Created Society ID: ${societyId}, Building Code: ${buildingCode}, Admin Code: ${adminCode}`);
    } else {
      console.error('Failed to create society:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error creating society:', err.message);
    process.exit(1);
  }

  // 2. Register an Admin for this society to approve requests later
  console.log('\n[2] Registering Admin for this society...');
  try {
    const res = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Admin Ravi',
        email: `admin_${randomSuffix}@maintainx.com`,
        password: testPassword,
        societyId: societyId,
        role: 'ADMIN',
        adminCode: adminCode
      })
    });
    const data = await res.json();
    if (data.success) {
      adminToken = data.data.token;
      console.log('   - Admin registered successfully!');
    } else {
      console.error('Failed to register admin:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error registering admin:', err.message);
    process.exit(1);
  }

  // 3. Register a NEW USER: verify unlinked registration is REJECTED, and valid registration requires flat & building
  console.log('\n[3] Testing strict resident registration (no unlinked accounts allowed)...');
  try {
    // 3A. Attempt without building/flat -> MUST FAIL
    const unlinkedRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Unlinked Resident',
        email: `unlinked_${randomSuffix}@maintainx.com`,
        password: testPassword,
        phone: `99901${Math.floor(10000 + Math.random() * 90000)}`
      })
    });
    const unlinkedData = await unlinkedRes.json();
    if (unlinkedRes.status === 400 && !unlinkedData.success) {
      console.log('   ✅ PASS: Unlinked resident registration was rejected with 400 as expected.');
    } else {
      console.error('   ❌ FAIL: Server permitted unlinked resident registration!', unlinkedData);
      process.exit(1);
    }

    // 3B. Register with building and flat -> MUST SUCCEED with flat and building linked
    const res = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'New Resident',
        email: testEmail,
        password: testPassword,
        phone: `99900${Math.floor(10000 + Math.random() * 90000)}`,
        buildingCode: buildingCode,
        flatNumber: '101'
      })
    });
    const data = await res.json();
    if (data.success) {
      userToken = data.data.token;
      const user = data.data.user;
      console.log(`   - Registered successfully! Name: ${user.name}, SocietyID: ${user.societyId}, FlatID: ${user.flatId}`);
      if (user.societyId !== null && user.flatId !== null) {
        console.log('   ✅ PASS: Resident account was strictly created WITH building and flat!');
      } else {
        console.error('   ❌ FAIL: Resident user has null society or flat!');
        process.exit(1);
      }
    } else {
      console.error('Failed to register user:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error registering user:', err.message);
    process.exit(1);
  }

  // 4. Submit Join Request
  console.log('\n[4] Submitting join request to Flat A101 (Flat "101")...');
  try {
    const res = await fetch(`${baseUrl}/auth/add-flat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${userToken}`
      },
      body: JSON.stringify({
        buildingCode: buildingCode,
        flatNumber: '101'
      })
    });
    const data = await res.json();
    if (data.success) {
      console.log(`   - Submitted! Message: ${data.message}`);
      console.log(`   - Returned payload check: ${JSON.stringify(data.data)}`);
      if (data.data.approvalStatus === 'PENDING') {
        console.log('   ✅ PASS: approvalStatus in returned payload is PENDING.');
      } else {
        console.error('   ❌ FAIL: Status is not PENDING!');
        process.exit(1);
      }
    } else {
      console.error('Failed to submit join request:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error joining flat:', err.message);
    process.exit(1);
  }

  // 5. Query user flats to ensure status is PENDING
  console.log('\n[5] Querying user flats to verify status...');
  try {
    const res = await fetch(`${baseUrl}/auth/my-flats`, {
      headers: { 'Authorization': `Bearer ${userToken}` }
    });
    const data = await res.json();
    if (data.success) {
      const flatMapping = data.data[0];
      console.log(`   - Flat Mapping returned: Flat: ${flatMapping.flatNo}, Building: ${flatMapping.buildingName}, Status: ${flatMapping.status}, ApprovalStatus: ${flatMapping.approvalStatus}`);
      if (flatMapping.approvalStatus === 'PENDING') {
        console.log('   ✅ PASS: UserFlat mapping is correctly in PENDING status.');
      } else {
        console.error('   ❌ FAIL: Incorrect UserFlat approvalStatus!');
        process.exit(1);
      }
    } else {
      console.error('Failed to query flats:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error querying flats:', err.message);
    process.exit(1);
  }

  // 6. Admin queries pending requests
  console.log('\n[6] Admin querying pending requests...');
  try {
    const res = await fetch(`${baseUrl}/auth/pending-requests`, {
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    const data = await res.json();
    if (data.success) {
      console.log(`   - Found ${data.data.length} pending requests.`);
      const reqItem = data.data.find(r => r.user.email === testEmail);
      if (reqItem) {
        userFlatMappingId = reqItem.id;
        console.log(`   ✅ PASS: Found pending request from ${testEmail} with mapping ID: ${userFlatMappingId}`);
      } else {
        console.error('   ❌ FAIL: Did not find pending request for user email!');
        process.exit(1);
      }
    } else {
      console.error('Failed to query pending requests:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error querying pending requests:', err.message);
    process.exit(1);
  }

  // 7. Admin approves request
  console.log(`\n[7] Admin approving request ID: ${userFlatMappingId}...`);
  try {
    const res = await fetch(`${baseUrl}/auth/approve-request/${userFlatMappingId}`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    const data = await res.json();
    if (data.success) {
      console.log(`   - Response message: ${data.message}`);
      console.log('   ✅ PASS: Approved request successfully.');
    } else {
      console.error('Failed to approve request:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error approving request:', err.message);
    process.exit(1);
  }

  // 8. Query user flats again to ensure status is APPROVED
  console.log('\n[8] Querying user flats again to check approved status...');
  try {
    const res = await fetch(`${baseUrl}/auth/my-flats`, {
      headers: { 'Authorization': `Bearer ${userToken}` }
    });
    const data = await res.json();
    if (data.success) {
      const flatMapping = data.data[0];
      console.log(`   - Flat Mapping returned: Flat: ${flatMapping.flatNo}, Status: ${flatMapping.status}, ApprovalStatus: ${flatMapping.approvalStatus}, isActive: ${flatMapping.isActive}`);
      if (flatMapping.approvalStatus === 'APPROVED' && flatMapping.isActive === true) {
        console.log('   ✅ PASS: Flat is now APPROVED and set to Active context!');
      } else {
        console.error('   ❌ FAIL: Incorrect final mapping state!');
        process.exit(1);
      }
    } else {
      console.error('Failed to query flats:', data.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('Error querying flats:', err.message);
    process.exit(1);
  }

  console.log('\n🎉 --- ALL JOIN REQUEST & ADMIN APPROVAL FLOW TESTS COMPLETED SUCCESSFULLY! ---');
  process.exit(0);
}

runApprovalIntegrationTests();
