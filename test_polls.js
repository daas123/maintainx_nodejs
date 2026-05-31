const baseUrl = 'http://localhost:3000/api';

async function runPollsTest() {
  console.log('🗳️ --- STARTING COMMUNITY POLLS INTEGRATION TESTS ---');

  let token = '';
  let pollId = '';
  let testUserEmail = `user_poll_${Date.now()}@test.com`;
  let societyId = null;

  // 1. Create a clean test society dynamically
  console.log('\n[1] Creating a clean test society...');
  try {
    const res = await fetch(`${baseUrl}/societies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Poll Test Towers',
        address: '999 Vote Street',
        city: 'Mumbai',
        pincode: '400099',
        buildingCode: `999${Math.floor(100 + Math.random() * 900)}`,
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
      console.log('✅ Clean society created successfully. ID:', societyId);
    } else {
      console.log('❌ Create society failed:', data.message);
      return;
    }
  } catch (err) {
    console.error('Error creating society:', err.message);
    return;
  }

  // 2. Register test user in this fresh society
  console.log(`\n[2] Registering test user in the fresh society (societyId: ${societyId})...`);
  try {
    const res = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Saad Voter',
        email: testUserEmail,
        password: 'securepassword123',
        phone: `99888${Math.floor(10000 + Math.random() * 90000)}`,
        societyId,
        role: 'OWNER',
        flatNumber: '101'
      })
    });
    const data = await res.json();
    if (data.success) {
      token = data.data.token;
      console.log('✅ User registered successfully. Token length:', token.length);
    } else {
      console.log('❌ Register user failed:', data.message);
      return;
    }
  } catch (err) {
    console.error('Error registering user:', err.message);
    return;
  }

  // 3. Create an active poll dynamically for this society
  console.log('\n[3] Creating active poll for the clean society via POST /api/polls/create...');
  try {
    const res = await fetch(`${baseUrl}/polls/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        societyId,
        question: 'Should we extend the children pool timing to 10 PM?',
        options: ['Yes, extend hours', 'No, safety hazard', 'Neutral']
      })
    });
    const data = await res.json();
    if (data.success) {
      pollId = data.data.id;
      console.log('✅ Active poll created successfully. ID:', pollId);
    } else {
      console.log('❌ Create poll failed:', data.message);
      return;
    }
  } catch (err) {
    console.error('Error creating poll:', err.message);
    return;
  }

  // 4. Fetch active poll (expect hasVoted: false and totalVotes: 0)
  console.log('\n[4] Fetching active poll via GET /api/polls/active...');
  try {
    const res = await fetch(`${baseUrl}/polls/active`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    console.log('Active Poll Status:', res.status);
    if (data.success && data.data) {
      const poll = data.data;
      console.log('✅ Found active poll:', poll.question);
      console.log('   - Options:', poll.options);
      console.log('   - Has Voted:', poll.hasVoted);
      console.log('   - Total Votes:', poll.totalVotes);
      if (poll.hasVoted === false && poll.totalVotes === 0) {
        console.log('✅ PASS: Poll defaults match fresh user state correctly.');
      } else {
        console.log('❌ FAIL: Expected hasVoted: false and totalVotes: 0, got:', poll);
        return;
      }
    } else {
      console.log('❌ FAIL: Active poll fetch failed or empty:', JSON.stringify(data));
      return;
    }
  } catch (err) {
    console.error('Error fetching active poll:', err.message);
    return;
  }

  // 5. Cast a vote on Option 0
  console.log(`\n[5] Casting vote on Option 0 via POST /api/polls/${pollId}/vote...`);
  try {
    const res = await fetch(`${baseUrl}/polls/${pollId}/vote`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ optionIndex: 0 })
    });
    const data = await res.json();
    console.log('Vote Response Status:', res.status);
    if (data.success) {
      console.log('✅ Vote recorded successfully. Updated stats:');
      console.log('   - totalVotes:', data.data.totalVotes);
      console.log('   - results:', JSON.stringify(data.data.results));
      
      const option0 = data.data.results[0];
      if (data.data.totalVotes === 1 && option0.percentage === 100 && option0.votes === 1) {
        console.log('✅ PASS: Real-time vote counts and percentage math computed correctly.');
      } else {
        console.log('❌ FAIL: Real-time math results incorrect:', data.data.results);
        return;
      }
    } else {
      console.log('❌ FAIL: Cast vote request returned failure:', data.message);
      return;
    }
  } catch (err) {
    console.error('Error casting vote:', err.message);
    return;
  }

  // 6. Test duplicate voting prevention (Double Voting)
  console.log('\n[6] Attempting to vote again on the same poll...');
  try {
    const res = await fetch(`${baseUrl}/polls/${pollId}/vote`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ optionIndex: 1 })
    });
    const data = await res.json();
    console.log('Double Vote Status:', res.status);
    if (res.status === 400 && data.success === false) {
      console.log('✅ PASS: Double voting successfully blocked by server. Message:', data.message);
    } else {
      console.log('❌ FAIL: Expected 400 Bad Request, got:', res.status, data);
      return;
    }
  } catch (err) {
    console.error('Error during double voting test:', err.message);
    return;
  }

  // 7. Query active poll again to verify persisted state
  console.log('\n[7] Fetching active poll again to check persistence...');
  try {
    const res = await fetch(`${baseUrl}/polls/active`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (data.success && data.data) {
      const poll = data.data;
      if (poll.hasVoted === true && poll.userVotedIndex === 0 && poll.totalVotes === 1) {
        console.log('✅ PASS: Persisted vote status verified.');
      } else {
        console.log('❌ FAIL: Persisted state mismatch:', poll);
        return;
      }
    } else {
      console.log('❌ FAIL: Query active poll failed.');
      return;
    }
  } catch (err) {
    console.error('Error re-fetching active poll:', err.message);
    return;
  }

  // 8. Hit dashboard endpoint and verify it returns live poll state
  console.log('\n[8] Querying GET /api/dashboard to verify dynamic opinionPoll payload...');
  try {
    const res = await fetch(`${baseUrl}/dashboard`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (data.success && data.data && data.data.opinionPoll) {
      const poll = data.data.opinionPoll;
      console.log('Dashboard opinionPoll payload:', JSON.stringify(poll));
      if (poll.id === pollId && poll.hasVoted === true && poll.userVotedIndex === 0 && poll.totalVotes === 1) {
        console.log('✅ PASS: Dashboard response returned live, database-backed community poll state correctly!');
      } else {
        console.log('❌ FAIL: Dashboard poll details mismatched:', poll);
        return;
      }
    } else {
      console.log('❌ FAIL: Dashboard query failed or did not return opinionPoll:', JSON.stringify(data));
      return;
    }
  } catch (err) {
    console.error('Error in dashboard verification:', err.message);
    return;
  }

  console.log('\n🎉 --- ALL COMMUNITY POLLS INTEGRATION TESTS PASSED SUCCESSFULLY! ---');
}

runPollsTest();
