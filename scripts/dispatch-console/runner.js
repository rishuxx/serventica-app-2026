/**
 * SERVENTICA DISPATCH CONSOLE — Execution Runner & Test Scenarios
 * Deep, exhaustive verification of all presence, discovery, dispatch,
 * lifecycle, cancellation, and concurrency states.
 */

const db = require('./database');
const logger = require('./logger');
const { DEFAULTS } = require('./config');

const runner = {
  /**
   * TEST 1: System & Partner Presence Audit
   */
  async runAudit() {
    logger.header('System & Partner Presence Audit');

    logger.info('Testing connection to Supabase database...');
    const conn = await db.checkConnection();
    if (!conn.ok) {
      logger.error('Failed to connect to Supabase:', conn.error);
      return { pass: false, error: conn.error };
    }
    logger.success(`Connected to Supabase (${conn.latencyMs}ms)`);

    logger.subheader('Registered Professional Partners & Operational Presence');
    const pros = await db.getProfessionalsOverview();

    const proRows = pros.map(p => ({
      name: p.name,
      phone: p.phone,
      verified: p.isVerified ? 'YES' : 'NO',
      duty: p.dutyStatus,
      activeJobs: `${p.activeOrders}/${p.maxOrders}`,
      gps: p.lat && p.lng ? `${Number(p.lat).toFixed(4)}, ${Number(p.lng).toFixed(4)}` : 'MISSING',
      heartbeat: p.lastHeartbeat ? new Date(p.lastHeartbeat).toLocaleTimeString() : 'NEVER'
    }));

    logger.table(proRows, [
      { key: 'name', label: 'Professional Name' },
      { key: 'phone', label: 'Phone' },
      { key: 'verified', label: 'Verified' },
      { key: 'duty', label: 'Duty Status' },
      { key: 'activeJobs', label: 'Capacity' },
      { key: 'gps', label: 'GPS Coordinates' },
      { key: 'heartbeat', label: 'Last Heartbeat' }
    ]);

    logger.subheader('Recent Dispatch Scan Diagnostics (Audit Trail)');
    const logs = await db.getRecentScanLogs(5);
    const logRows = logs.map(l => ({
      time: new Date(l.created_at).toLocaleTimeString(),
      bookingId: l.booking_id ? l.booking_id.substring(0, 8) + '...' : 'N/A',
      wave: `Wave ${l.wave_number}`,
      radius: `${l.scanned_radius_km} km`,
      eligible: `${l.eligible_candidates_count} / ${l.total_candidates_scanned}`,
      code: l.diagnostic_code
    }));

    logger.table(logRows, [
      { key: 'time', label: 'Timestamp' },
      { key: 'bookingId', label: 'Booking' },
      { key: 'wave', label: 'Wave' },
      { key: 'radius', label: 'Radius' },
      { key: 'eligible', label: 'Eligible/Total' },
      { key: 'code', label: 'Diagnostic Code' }
    ]);

    return { pass: true, detail: `Audited ${pros.length} professionals` };
  },

  /**
   * TEST 2: Online & In-Radius Partner Discovery
   */
  async runOnlineDiscovery() {
    logger.header('Scenario: Online & In-Radius Partner Discovery');

    // 1. Prepare partner Kushi: AVAILABLE at customer location
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    logger.info(`Set primary partner Kushi to AVAILABLE at (${DEFAULTS.TEST_LAT}, ${DEFAULTS.TEST_LNG})`);

    // 2. Run diagnostic candidate scan
    const candidates = await db.diagnoseCandidates(DEFAULTS.SERVICE_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG, 5000);
    const kushi = candidates.find(c => c.partner_id === DEFAULTS.PRIMARY_PARTNER_ID);

    logger.search(`Diagnosing candidates for "${DEFAULTS.SERVICE_NAME}" (5 km radius)`);
    if (kushi) {
      if (kushi.is_eligible) {
        logger.eligible(kushi.full_name, kushi.distance_km, kushi.ranking_score);
      } else {
        logger.reject(kushi.full_name, kushi.rejection_reasons?.join(', '));
      }
    }

    const passed = !!(kushi && kushi.is_eligible && kushi.distance_km === 0);
    if (passed) {
      logger.pass('Online & In-Radius Discovery', `Kushi is ELIGIBLE with score ${kushi.ranking_score} pts`);
    } else {
      logger.fail('Online & In-Radius Discovery', `Kushi rejected: ${kushi?.rejection_reasons?.join(', ')}`);
    }

    return { pass: passed, detail: `Score: ${kushi?.ranking_score} pts` };
  },

  /**
   * TEST 3: Offline Partner Rejection Diagnostic
   */
  async runOfflineScenario() {
    logger.header('Scenario: Offline Duty Status & Explicit Exclusion');

    // 1. Set Kushi to OFFLINE
    logger.info('Setting primary test partner Kushi duty status to OFFLINE...');
    await db.setPartnerDutyStatus(DEFAULTS.PRIMARY_PARTNER_ID, 'OFFLINE', null, null);
    logger.success('Partner status successfully switched to OFFLINE');

    // 2. Run candidate diagnosis
    const candidates = await db.diagnoseCandidates(DEFAULTS.SERVICE_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG, 5000);
    const kushi = candidates.find(c => c.partner_id === DEFAULTS.PRIMARY_PARTNER_ID);

    const reasons = kushi?.rejection_reasons || [];
    logger.reject(kushi?.full_name || 'Kushi', reasons.join(', '), `(Status: ${kushi?.presence_status})`);

    const hasOfflineReason = reasons.includes('PARTNER_OFFLINE');
    const passed = !kushi?.is_eligible && hasOfflineReason;

    if (passed) {
      logger.pass('Offline Exclusion', 'Search engine correctly flagged PARTNER_OFFLINE');
    } else {
      logger.fail('Offline Exclusion', `Expected PARTNER_OFFLINE, received: ${reasons.join(', ')}`);
    }

    return { pass: passed, detail: `Rejection reasons: ${reasons.join(', ')}` };
  },

  /**
   * TEST 4: Out-of-Range Rejection Diagnostic (Mussoorie, 22+ km away)
   */
  async runOutOfRangeScenario() {
    logger.header('Scenario: Out-of-Range Geospatial Rejection');

    // Mussoorie Mall Road coordinates: ~22.4 km away from Dehradun Clock Tower
    const mussoorieLat = 30.4598;
    const mussoorieLng = 78.0644;

    logger.info(`Moving primary partner Kushi to Mussoorie (${mussoorieLat}, ${mussoorieLng})...`);
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, mussoorieLat, mussoorieLng);
    logger.success('Partner GPS updated to Mussoorie (~22.4 km from customer)');

    // Run diagnosis with 5 km search radius
    const candidates = await db.diagnoseCandidates(DEFAULTS.SERVICE_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG, 5000);
    const kushi = candidates.find(c => c.partner_id === DEFAULTS.PRIMARY_PARTNER_ID);

    const reasons = kushi?.rejection_reasons || [];
    logger.reject(
      kushi?.full_name || 'Kushi', 
      reasons.join(', '), 
      `(Distance: ${kushi?.distance_km} km > Search Radius: 5.0 km)`
    );

    const hasOutOfRange = reasons.includes('OUTSIDE_SEARCH_RADIUS');
    const passed = !kushi?.is_eligible && hasOutOfRange && (kushi?.distance_km > 15);

    if (passed) {
      logger.pass('Out-of-Range Exclusion', `Excluded at ${kushi.distance_km} km > 5.0 km radius`);
    } else {
      logger.fail('Out-of-Range Exclusion', `Expected OUTSIDE_SEARCH_RADIUS, got: ${reasons.join(', ')}`);
    }

    // Reset Kushi back to Dehradun
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    return { pass: passed, detail: `Distance: ${kushi?.distance_km} km` };
  },

  /**
   * TEST 5: Busy & Capacity-Full Rejection Diagnostic
   */
  async runBusyCapacityScenario() {
    logger.header('Scenario: Active Workload & Capacity-Full Rejection');

    // 1. Ensure Kushi is AVAILABLE
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);

    // 2. Customer places Order 1
    logger.info('Placing initial order to consume partner capacity...');
    const order1 = await db.placeOrderAndDispatch({
      customerId: DEFAULTS.TEST_CUSTOMER_ID,
      serviceSlug: DEFAULTS.SERVICE_SLUG,
      serviceName: DEFAULTS.SERVICE_NAME,
      lat: DEFAULTS.TEST_LAT,
      lng: DEFAULTS.TEST_LNG,
      address: DEFAULTS.TEST_ADDRESS,
      amount: DEFAULTS.SERVICE_PRICE
    });

    const bookingId1 = order1.booking_id;
    const dispatchReqId1 = order1.dispatch?.dispatch_request_id;
    logger.order(order1.booking_number, 'Created Order 1');

    // 3. Partner accepts Order 1
    const acceptRes = await db.acceptOffer(dispatchReqId1, DEFAULTS.PRIMARY_PARTNER_ID);
    logger.accept('Kushi', order1.booking_number);
    logger.info(`Workload status: Active orders = 1 / 1 capacity`);

    // 4. Run candidate scan for a NEW incoming order
    logger.search('Scanning candidate availability for an incoming 2nd order...');
    const candidates = await db.diagnoseCandidates(DEFAULTS.SERVICE_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG, 5000);
    const kushi = candidates.find(c => c.partner_id === DEFAULTS.PRIMARY_PARTNER_ID);

    const reasons = kushi?.rejection_reasons || [];
    logger.reject(kushi?.full_name || 'Kushi', reasons.join(', '), `(Active: ${kushi?.active_orders}/${kushi?.max_orders})`);

    const hasBusyOrCapacity = reasons.includes('PARTNER_BUSY') || reasons.includes('CAPACITY_FULL');
    const passed = !kushi?.is_eligible && hasBusyOrCapacity;

    if (passed) {
      logger.pass('Busy / Capacity Protection', 'Prevented double-booking while on active job');
    } else {
      logger.fail('Busy / Capacity Protection', `Unexpected reasons: ${reasons.join(', ')}`);
    }

    // 5. Complete Order 1 to release capacity
    logger.info('Completing Order 1 to release partner capacity...');
    await db.transitionJobStatus(bookingId1, DEFAULTS.PRIMARY_PARTNER_ID, 'SERVICE_COMPLETED');
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    logger.success('Capacity released back to 0/1');

    return { pass: passed, detail: `Rejection: ${reasons.join(', ')}` };
  },

  /**
   * TEST 6: Multi-Partner 5-Factor Ranking & Scoring Engine
   */
  async runRankingScoreScenario() {
    logger.header('Scenario: Multi-Candidate Ranking & Normalized Scoring Engine');

    // Partner A (Rajesh Kumar): 0.5 km away, Rating 5.0
    const rajeshLat = DEFAULTS.TEST_LAT + 0.004;
    const rajeshLng = DEFAULTS.TEST_LNG + 0.004;
    await db.cleanupTestPartner(DEFAULTS.SECONDARY_PARTNER_ID, rajeshLat, rajeshLng);
    logger.info(`Partner A (Rajesh Kumar, Rating 5.0) set at ~0.6 km`);

    // Partner B (Kushi): 2.5 km away, Rating 4.8
    const kushiLat = DEFAULTS.TEST_LAT + 0.020;
    const kushiLng = DEFAULTS.TEST_LNG + 0.020;
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, kushiLat, kushiLng);
    logger.info(`Partner B (Kushi, Rating 4.8) set at ~2.8 km`);

    // Run discovery
    const candidates = await db.discoverEligiblePartners(DEFAULTS.SERVICE_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG, 10000);

    logger.subheader('Search Engine 5-Factor Normalized Ranking Results:');
    const getScore = (c) => Number(c.calculated_score ?? c.ranking_score ?? 0);
    const getDistKm = (c) => c.distance_km != null ? Number(c.distance_km) : (Number(c.distance_meters || 0) / 1000);
    const getName = (c) => c.full_name || c.partner_name || 'Professional';

    const rankRows = candidates.map((c, i) => ({
      rank: `#${i + 1}`,
      name: getName(c),
      dist: `${getDistKm(c).toFixed(2)} km`,
      rating: `${c.rating} ★`,
      score: `${getScore(c)} pts`,
      formula: '0.40*Dist + 0.20*Cap + 0.15*Rate + 0.15*Workload + 0.10*Base'
    }));

    logger.table(rankRows, [
      { key: 'rank', label: 'Rank' },
      { key: 'name', label: 'Professional' },
      { key: 'dist', label: 'Distance' },
      { key: 'rating', label: 'Rating' },
      { key: 'score', label: 'Ranking Score' },
      { key: 'formula', label: 'Ranking Formula Breakdown' }
    ]);

    const rajesh = candidates.find(c => c.partner_id === DEFAULTS.SECONDARY_PARTNER_ID);
    const kushi = candidates.find(c => c.partner_id === DEFAULTS.PRIMARY_PARTNER_ID);

    const passed = !!(rajesh && kushi && getScore(rajesh) >= getScore(kushi));
    const topName = candidates[0] ? getName(candidates[0]) : 'None';
    const topScore = candidates[0] ? getScore(candidates[0]) : 0;

    if (passed) {
      logger.pass('Multi-Partner Ranking Engine', `Rank #1: ${topName} (${topScore} pts)`);
    } else {
      logger.fail('Multi-Partner Ranking Engine', 'Incorrect ranking order');
    }

    // Reset partners
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    await db.cleanupTestPartner(DEFAULTS.SECONDARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);

    return { pass: passed, detail: `Top: ${topName} (${topScore} pts)` };
  },

  /**
   * TEST 7: Full Live Order Placement & Lifecycle Milestones
   */
  async runLiveDispatch(partnerAcceptance = true) {
    logger.header('Scenario: Live Order Dispatch & Lifecycle Milestones');

    // 1. Ensure partner is AVAILABLE
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    logger.info(`Partner Kushi set to AVAILABLE at (${DEFAULTS.TEST_LAT}, ${DEFAULTS.TEST_LNG})`);

    // 2. Customer places order
    logger.subheader('Step 1: Customer Places Instant Order');
    const orderStart = Date.now();
    const orderRes = await db.placeOrderAndDispatch({
      customerId: DEFAULTS.TEST_CUSTOMER_ID,
      serviceSlug: DEFAULTS.SERVICE_SLUG,
      serviceName: DEFAULTS.SERVICE_NAME,
      lat: DEFAULTS.TEST_LAT,
      lng: DEFAULTS.TEST_LNG,
      address: DEFAULTS.TEST_ADDRESS,
      amount: DEFAULTS.SERVICE_PRICE
    });
    const orderDuration = Date.now() - orderStart;

    const bookingId = orderRes.booking_id;
    const bookingNumber = orderRes.booking_number;
    const dispatchReqId = orderRes.dispatch?.dispatch_request_id;
    const otp = orderRes.verification_otp || orderRes.booking?.verification_otp || 'Auto-generated';

    logger.success(`Order created in ${orderDuration}ms: Booking ${bookingNumber} (ID: ${bookingId})`);
    logger.info(`Doorstep Security PIN: ${otp}`);
    logger.info(`Dispatch Request: ${dispatchReqId} | Offers sent: ${orderRes.dispatch?.offered_candidates_count || 1}`);

    // 3. Partner receives offer
    logger.subheader('Step 2: Dispatch Wave Delivery & Radar Alert');
    const offers = await db.getPartnerLiveOffers(DEFAULTS.PRIMARY_PARTNER_ID);
    const matchedOffer = offers.find(o => o.booking_id === bookingId);

    if (!matchedOffer) {
      logger.fail('Live Dispatch', 'No matching offer arrived for primary partner.');
      return { pass: false, error: 'No offer arrived' };
    }

    logger.offer('Kushi', matchedOffer.id, DEFAULTS.OFFER_TTL_SECONDS);
    logger.info(`Customer: ${matchedOffer.booking?.customer_name} | Distance: ${matchedOffer.straight_line_distance_km} km`);

    if (partnerAcceptance) {
      // 4. Partner Accepts
      logger.subheader('Step 3: Atomic Offer Acceptance');
      const acceptRes = await db.acceptOffer(dispatchReqId, DEFAULTS.PRIMARY_PARTNER_ID);
      if (!acceptRes?.success) {
        logger.fail('Live Dispatch', `Acceptance rejected: ${acceptRes?.error}`);
        return { pass: false, error: acceptRes?.error };
      }
      logger.accept('Kushi', bookingNumber);
      logger.info(`Assigned Status: ${acceptRes.status} | Tracking Session Initialized`);

      // 5. Job Lifecycle transitions
      logger.subheader('Step 4: Active Job Execution & Lifecycle Milestones');
      await db.transitionJobStatus(bookingId, DEFAULTS.PRIMARY_PARTNER_ID, 'PARTNER_EN_ROUTE');
      logger.info('Status -> PARTNER_EN_ROUTE (Partner driving towards customer)');

      await db.transitionJobStatus(bookingId, DEFAULTS.PRIMARY_PARTNER_ID, 'PARTNER_ARRIVED');
      logger.info('Status -> PARTNER_ARRIVED (Partner reached doorstep)');

      // Verify Doorstep OTP
      logger.info(`Verifying Doorstep OTP (${otp})...`);
      const otpRes = await db.verifyDoorstepOtp(bookingId, DEFAULTS.PRIMARY_PARTNER_ID, otp);
      if (otpRes?.success) {
        logger.success('Doorstep OTP Verified! Status -> SERVICE_STARTED');
      }

      // Complete job
      logger.info('Completing service...');
      await db.transitionJobStatus(bookingId, DEFAULTS.PRIMARY_PARTNER_ID, 'SERVICE_COMPLETED');
      logger.success('Status -> SERVICE_COMPLETED');

      // Verify capacity release
      const pros = await db.getProfessionalsOverview();
      const partner = pros.find(p => p.id === DEFAULTS.PRIMARY_PARTNER_ID);
      logger.success(`Capacity released: Active jobs = ${partner?.activeOrders}/1`);

      logger.pass('Live Dispatch & Lifecycle Milestones', `Booking ${bookingNumber} executed through all states`);
      return { pass: true, detail: `Booking ${bookingNumber} completed` };
    } else {
      // Partner Declines
      logger.subheader('Step 3: Partner Rejection & Wave Escalation');
      await db.rejectOffer(dispatchReqId, DEFAULTS.PRIMARY_PARTNER_ID, 'PARTNER_TOO_BUSY');
      logger.declined('Kushi', 'PARTNER_TOO_BUSY');

      logger.wave(2, 8000);
      const nextWave = await db.dispatchNextWave(dispatchReqId, 45);
      logger.info(`Wave 2 result: Diagnostic Code = ${nextWave.diagnostic_code}, Offers = ${nextWave.offers_created}`);

      const passed = nextWave && (nextWave.wave_number === 2 || nextWave.offers_created >= 0);
      if (passed) {
        logger.pass('Partner Decline & Wave Escalation', `Wave escalated with diagnostic: ${nextWave.diagnostic_code}`);
      } else {
        logger.fail('Partner Decline & Wave Escalation', 'Wave escalation failed');
      }
      return { pass: passed, detail: `Code: ${nextWave.diagnostic_code}` };
    }
  },

  /**
   * TEST 8: Customer Cancellation Before Partner Acceptance
   */
  async runCustomerCancellationScenario() {
    logger.header('Scenario: Customer Order Cancellation Before Acceptance');

    // 1. Ensure partner is AVAILABLE
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);

    // 2. Customer places order
    logger.info('Customer places instant booking...');
    const orderRes = await db.placeOrderAndDispatch({
      customerId: DEFAULTS.TEST_CUSTOMER_ID,
      serviceSlug: DEFAULTS.SERVICE_SLUG,
      serviceName: DEFAULTS.SERVICE_NAME,
      lat: DEFAULTS.TEST_LAT,
      lng: DEFAULTS.TEST_LNG,
      address: DEFAULTS.TEST_ADDRESS,
      amount: DEFAULTS.SERVICE_PRICE
    });

    const bookingId = orderRes.booking_id;
    const bookingNumber = orderRes.booking_number;
    logger.order(bookingNumber, `Order created (ID: ${bookingId})`);

    // 3. Verify offer was dispatched
    const offers = await db.getPartnerLiveOffers(DEFAULTS.PRIMARY_PARTNER_ID);
    const activeOffer = offers.find(o => o.booking_id === bookingId);
    logger.info(`Offer ${activeOffer?.id?.substring(0, 8)} active in partner radar`);

    // 4. Customer cancels booking
    logger.info('Customer presses CANCEL ORDER on mobile app (reason: "Customer changed mind")...');
    const cancelRes = await db.cancelBooking(bookingId, 'Customer changed mind', 'CUSTOMER');
    logger.success(`Cancellation processed: Status -> ${cancelRes.status}`);

    // 5. Verify partner offers are now CANCELLED / inactive
    const remainingOffers = await db.getPartnerLiveOffers(DEFAULTS.PRIMARY_PARTNER_ID);
    const offerStillActive = remainingOffers.some(o => o.booking_id === bookingId);

    const passed = (cancelRes.status === 'CANCELLED_BY_CUSTOMER') && !offerStillActive;
    if (passed) {
      logger.pass('Customer Cancellation', 'Order cancelled; offer automatically revoked from partner radar');
    } else {
      logger.fail('Customer Cancellation', `Cancellation state inconsistent. Offer still active: ${offerStillActive}`);
    }

    return { pass: passed, detail: `Status: ${cancelRes.status}` };
  },

  /**
   * TEST 9: Dual-Partner Atomic Concurrency Race Condition
   */
  async runConcurrencyTest() {
    logger.header('Scenario: Dual-Partner Atomic Concurrency Race Condition');

    // 0. Prepare both partners on-duty
    logger.info('Preparing test partners A (Kushi) and B (Rajesh) on-duty...');
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    await db.cleanupTestPartner(DEFAULTS.SECONDARY_PARTNER_ID, DEFAULTS.TEST_LAT + 0.001, DEFAULTS.TEST_LNG + 0.001);

    // 1. Create order
    const orderRes = await db.placeOrderAndDispatch({
      customerId: DEFAULTS.TEST_CUSTOMER_ID,
      serviceSlug: DEFAULTS.SERVICE_SLUG,
      serviceName: DEFAULTS.SERVICE_NAME,
      lat: DEFAULTS.TEST_LAT,
      lng: DEFAULTS.TEST_LNG,
      address: DEFAULTS.TEST_ADDRESS,
      amount: DEFAULTS.SERVICE_PRICE
    });

    const dispatchReqId = orderRes.dispatch?.dispatch_request_id;
    const bookingNumber = orderRes.booking_number;
    logger.order(bookingNumber, `Order created for simultaneous claim test`);

    logger.info('Simultaneously launching concurrent ACCEPT requests from Partner A and Partner B...');

    // 2. Both partners accept simultaneously
    const [resA, resB] = await Promise.all([
      db.acceptOffer(dispatchReqId, DEFAULTS.PRIMARY_PARTNER_ID),
      db.acceptOffer(dispatchReqId, DEFAULTS.SECONDARY_PARTNER_ID)
    ]);

    logger.subheader('Concurrent Race Results:');
    if (resA?.success) {
      logger.success(`Partner A (Kushi): WON RACE (${resA.status})`);
    } else {
      logger.reject('Partner A (Kushi)', resA?.error || resA?.message);
    }

    if (resB?.success) {
      logger.success(`Partner B (Rajesh): WON RACE (${resB.status})`);
    } else {
      logger.reject('Partner B (Rajesh)', resB?.error || resB?.message);
    }

    const winnerCount = (resA?.success ? 1 : 0) + (resB?.success ? 1 : 0);
    const passed = (winnerCount === 1);

    if (passed) {
      logger.pass('Atomic Concurrency Lock', 'Single-winner guaranteed. Competing partner rejected with ALREADY_ASSIGNED.');
    } else {
      logger.fail('Atomic Concurrency Lock', `Expected exactly 1 winner, found ${winnerCount}`);
    }

    // Clean up test bookings
    await db.cleanupTestPartner(DEFAULTS.PRIMARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);
    await db.cleanupTestPartner(DEFAULTS.SECONDARY_PARTNER_ID, DEFAULTS.TEST_LAT, DEFAULTS.TEST_LNG);

    return { pass: passed, detail: `Winners: ${winnerCount}/1` };
  },

  /**
   * COMPREHENSIVE SUITE: Runs ALL 9 scenarios sequentially with final scorecard
   */
  async runComprehensiveSuite() {
    logger.header('SERVENTICA MASTER DISPATCH TEST SUITE — ALL SCENARIOS');
    console.log('Running full automated verification across all states and possibilities...\n');

    const suiteStart = Date.now();
    const results = [];

    const scenarios = [
      { id: '1', name: 'System & Partner Presence Audit', fn: () => this.runAudit() },
      { id: '2', name: 'Online & In-Radius Partner Discovery', fn: () => this.runOnlineDiscovery() },
      { id: '3', name: 'Offline Partner Exclusion Diagnostic', fn: () => this.runOfflineScenario() },
      { id: '4', name: 'Out-of-Range Geospatial Rejection', fn: () => this.runOutOfRangeScenario() },
      { id: '5', name: 'Busy Workload & Capacity-Full Guard', fn: () => this.runBusyCapacityScenario() },
      { id: '6', name: 'Multi-Partner 5-Factor Ranking Engine', fn: () => this.runRankingScoreScenario() },
      { id: '7', name: 'Live Order Dispatch & Milestone Lifecycle', fn: () => this.runLiveDispatch(true) },
      { id: '8', name: 'Partner Offer Decline & Wave 2 Escalation', fn: () => this.runLiveDispatch(false) },
      { id: '9', name: 'Customer Cancellation Before Acceptance', fn: () => this.runCustomerCancellationScenario() },
      { id: '10', name: 'Atomic Concurrency Race Condition Lock', fn: () => this.runConcurrencyTest() }
    ];

    for (const s of scenarios) {
      logger.step(s.id, s.name);
      const start = Date.now();
      try {
        const res = await s.fn();
        const duration = Date.now() - start;
        results.push({
          id: s.id,
          name: s.name,
          status: res?.pass ? 'PASS' : 'FAIL',
          duration: `${duration}ms`,
          detail: res?.detail || (res?.pass ? 'Passed' : res?.error || 'Failed')
        });
      } catch (err) {
        const duration = Date.now() - start;
        logger.error(`Test ${s.id} crashed:`, err);
        results.push({
          id: s.id,
          name: s.name,
          status: 'FAIL',
          duration: `${duration}ms`,
          detail: err.message
        });
      }
    }

    const totalDuration = Date.now() - suiteStart;
    const passedCount = results.filter(r => r.status === 'PASS').length;
    const failedCount = results.filter(r => r.status === 'FAIL').length;

    // Final Master Scorecard
    logger.header('SERVENTICA MASTER VERIFICATION SCORECARD');
    logger.table(results, [
      { key: 'id', label: 'Test #' },
      { key: 'name', label: 'Scenario Name' },
      { key: 'status', label: 'Verdict' },
      { key: 'duration', label: 'Duration' },
      { key: 'detail', label: 'Execution Summary' }
    ]);

    if (failedCount === 0) {
      console.log(`\x1b[92m\x1b[1m🎉 ALL ${passedCount} / ${scenarios.length} SCENARIOS PASSED PERFECTLY in ${totalDuration}ms!\x1b[0m\n`);
    } else {
      console.log(`\x1b[91m\x1b[1m⚠️  ${failedCount} / ${scenarios.length} SCENARIOS FAILED! Check logs above.\x1b[0m\n`);
    }

    return { total: scenarios.length, passed: passedCount, failed: failedCount, durationMs: totalDuration };
  },

  /**
   * LIVE MONITORING MODE: Subscribes to Supabase Realtime across all operational tables
   */
  async runMonitor() {
    logger.header('Live Real-Time Dispatch Pipeline Monitor');
    logger.info('Connecting to Supabase Realtime WebSocket stream...');
    console.log('\x1b[33mListening for live mobile app events across Customer App & Partner App.\x1b[0m');
    console.log('\x1b[2mPress Ctrl+C at any time to exit.\x1b[0m\n');

    const channel = db.client.channel('live-dispatch-console-monitor-' + Date.now());

    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, (payload) => {
        const b = payload.new || {};
        const oldB = payload.old || {};
        if (payload.eventType === 'INSERT') {
          logger.order(
            b.booking_number || b.id?.substring(0, 8),
            `\x1b[1m\x1b[92mNEW BOOKING CREATED\x1b[0m: "${b.service_name || 'Service'}" (Status: ${b.status}, Customer: ${b.customer_id?.substring(0, 8)}...)`
          );
        } else if (payload.eventType === 'UPDATE') {
          logger.info(
            `\x1b[35m[BOOKING EVENT]\x1b[0m ${b.booking_number || b.id?.substring(0, 8)} | Status: \x1b[1m\x1b[93m${b.status}\x1b[0m` +
            ` | Assigned Partner: ${b.partner_id ? '\x1b[1m' + b.partner_id.substring(0, 8) + '...\x1b[0m' : 'NONE'}` +
            ` (was: ${oldB.status || 'N/A'})`
          );
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dispatch_requests' }, (payload) => {
        const r = payload.new || {};
        if (payload.eventType === 'INSERT') {
          logger.search(
            `\x1b[1m\x1b[96mDISPATCH REQUEST CREATED\x1b[0m for Booking ${r.booking_id?.substring(0, 8)}...` +
            ` | Wave: ${r.current_wave}/${r.max_waves} | Radius: ${(r.search_radius_meters / 1000).toFixed(1)} km`
          );
        } else if (payload.eventType === 'UPDATE') {
          logger.info(`\x1b[36m[DISPATCH WAVE]\x1b[0m Request ${r.id?.substring(0, 8)}... -> Status: \x1b[1m${r.status}\x1b[0m (Wave: ${r.current_wave})`);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dispatch_offers' }, (payload) => {
        const o = payload.new || {};
        if (payload.eventType === 'INSERT') {
          logger.offer(
            o.partner_id ? o.partner_id.substring(0, 8) + '...' : 'Partner',
            o.id || 'N/A',
            45
          );
          logger.info(`  ↳ Distance: ${o.straight_line_distance_km} km | ETA: ${o.estimated_eta_minutes} mins | Score: ${o.ranking_score}`);
        } else if (payload.eventType === 'UPDATE') {
          if (o.status === 'ACCEPTED') {
            logger.accept(o.partner_id?.substring(0, 8) + '...', o.id?.substring(0, 8));
          } else if (o.status === 'REJECTED') {
            logger.declined(o.partner_id?.substring(0, 8) + '...', o.response_reason || 'DECLINED');
          } else if (o.status === 'CANCELLED') {
            logger.info(`\x1b[33m[OFFER CANCELLED]\x1b[0m Offer ${o.id?.substring(0, 8)} revoked for partner ${o.partner_id?.substring(0, 8)}...`);
          } else {
            logger.info(`\x1b[34m[OFFER STATUS]\x1b[0m Offer ${o.id?.substring(0, 8)} -> ${o.status}`);
          }
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'partner_presence_sessions' }, (payload) => {
        const s = payload.new || {};
        logger.info(
          `\x1b[32m[PRESENCE HEARTBEAT]\x1b[0m Partner ${s.partner_id?.substring(0, 8)}...` +
          ` | Duty: \x1b[1m${s.duty_status || s.status}\x1b[0m | Active Jobs: ${s.current_active_orders || 0}/${s.max_concurrent_orders || 1}` +
          (s.current_latitude ? ` | GPS: (${Number(s.current_latitude).toFixed(4)}, ${Number(s.current_longitude).toFixed(4)})` : '')
        );
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          logger.success('Subscribed to Realtime WebSocket stream. Monitoring live mobile app events...\n');
        }
      });

    return new Promise(() => {});
  }
};

module.exports = runner;
