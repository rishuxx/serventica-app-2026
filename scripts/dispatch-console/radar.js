/**
 * Dispatch radar for the customer and partner apps.
 * Set DISPATCH_RADAR_SERVICE_ROLE_KEY (server-side only) for fleet-wide watch.
 */
const readline = require('node:readline/promises');
const { createClient } = require('@supabase/supabase-js');
const { spawn } = require('node:child_process');
const db = require('./database');
const { DEFAULTS, SUPABASE_URL } = require('./config');

const TEST_ORDER = {
  customerId: '6e9fc42b-8f70-4c39-9278-49d33043aac9',
  serviceSlug: 'helping-hand',
  serviceName: 'Helping Hand',
  lat: 30.3438,
  lng: 77.9532,
  address: 'Prem Nagar, Dehradun, Uttarakhand 248007',
  amount: 249,
};

function log(stage, message) {
  console.log(`[${new Date().toISOString()}] [${stage}] ${message}`);
}

async function printFleetStatus() {
  const { data, error } = await db.client.rpc('rpc_get_professionals_presence_overview');
  if (error) throw new Error(error.message);
  console.table((data ?? []).map((p) => ({
    partner: p.full_name,
    status: p.status,
    jobs: `${p.current_active_orders ?? 0}/${p.max_concurrent_orders ?? 1}`,
    latitude: p.current_latitude,
    longitude: p.current_longitude,
    heartbeat: p.last_heartbeat_at,
    fresh: p.last_heartbeat_at ? Date.now() - Date.parse(p.last_heartbeat_at) <= 120 * 60_000 : false,
  })));
}

function printScan(scan) {
  log('SCAN', `${scan.booking_id} | wave ${scan.wave_number} | ${scan.scanned_radius_km} km | pickup (${scan.pickup_lat}, ${scan.pickup_lng})`);
  log('SEARCH', `${scan.total_candidates_scanned} checked | ${scan.eligible_candidates_count} eligible | ${scan.diagnostic_code}`);
  const candidates = scan.details?.candidates ?? [];
  if (candidates.length) {
    let rank = 0;
    console.table(candidates.map((c) => {
      const radius = Number(scan.scanned_radius_km) * 1000;
      const rating = Number(c.rating ?? 4.8);
      return {
        rank: c.eligible ? ++rank : '-',
        partner: c.name,
        meters: c.distance_meters >= 0 ? c.distance_meters : '-',
        distance: c.distance_meters >= 0 ? (Math.max(0, 1 - c.distance_meters / radius) * 40).toFixed(2) : '-',
        capacity: ((c.max_orders - c.active_orders) / Math.max(1, c.max_orders) * 20).toFixed(2),
        rating: (rating / 5 * 15).toFixed(2),
        load: (Math.max(0, 10 - c.active_orders * 5) / 10 * 15).toFixed(2),
        base: 10,
        score: c.eligible ? c.score : '-',
        eligibility: c.eligible ? 'ELIGIBLE' : c.reasons.join(', '),
      };
    }));
  }
  for (const target of scan.details?.partners_offered ?? []) {
    log('SELECTED', `${target.full_name} | ${target.score} pts | offer ${target.offer_id}`);
  }
}

function logOffer(offer, previous) {
  const transition = !previous || previous.status !== offer.status || previous.wave_number !== offer.wave_number;
  const reference = `${offer.id} | request ${offer.dispatch_request_id} | partner ${offer.partner_id} | wave ${offer.wave_number}`;
  if (transition && offer.status === 'OFFERED') {
    log('OFFER SAVED', `${reference} | ${offer.straight_line_distance_km} km | ETA ${offer.estimated_eta_minutes} min | expires ${offer.expires_at}`);
    log('BROADCAST', offer.broadcast_queued_at ? `Queued ${offer.broadcast_queued_at} for partner:offers:${offer.partner_id}` : 'No queue timestamp recorded');
  }
  if (offer.popup_displayed_at && previous?.popup_displayed_at !== offer.popup_displayed_at) {
    log('PHONE POPUP', `${reference} | device reported display at ${offer.popup_displayed_at}`);
  }
  if (transition && offer.status !== 'OFFERED') {
    log(offer.status, `${reference}${offer.rejection_reason ? ` | ${offer.rejection_reason}` : ''}`);
  }
}

function monitorPhone() {
  const serial = process.env.DISPATCH_RADAR_ADB_SERIAL;
  if (!serial) return undefined;
  let stopping = false;
  const processHandle = spawn('adb', ['-s', serial, 'logcat', '-T', '1', '-s', 'ReactNativeJS']);
  const lines = readline.createInterface({ input: processHandle.stdout });
  lines.on('line', (line) => {
    if (line.includes('[Dispatch] Offer popup displayed')) log('PHONE POPUP (ADB)', line);
  });
  processHandle.on('error', (error) => log('ADB ERROR', error.message));
  processHandle.on('exit', (code) => {
    if (code && !stopping) log('ADB ERROR', `Log stream exited with code ${code}`);
  });
  return () => {
    stopping = true;
    lines.close();
    processHandle.kill();
  };
}

async function startContinuousWatch(requestId) {
  const key = process.env.DISPATCH_RADAR_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key && !requestId) {
    throw new Error('Set DISPATCH_RADAR_SERVICE_ROLE_KEY in this terminal to watch real orders across the fleet.');
  }
  const client = key ? createClient(SUPABASE_URL, key, { auth: { persistSession: false } }) : db.client;
  const channel = client.channel(`dispatch-radar-${Date.now()}`);
  const offers = new Map();
  const stopPhoneMonitor = monitorPhone();
  const seenScans = new Set();
  const since = new Date().toISOString();
  const offerFields = 'id,dispatch_request_id,partner_id,wave_number,status,estimated_eta_minutes,straight_line_distance_km,ranking_score,expires_at,broadcast_queued_at,popup_displayed_at,updated_at,rejection_reason';
  const showOffer = (offer) => {
    const previous = offers.get(offer.id);
    if (previous && Date.parse(offer.updated_at) < Date.parse(previous.updated_at)) return;
    logOffer(offer, previous);
    offers.delete(offer.id);
    offers.set(offer.id, offer);
    if (offers.size > 5000) offers.delete(offers.keys().next().value);
  };

  const showScan = (scan) => {
    if (seenScans.has(scan.id)) return;
    seenScans.add(scan.id);
    if (seenScans.size > 5000) seenScans.delete(seenScans.values().next().value);
    printScan(scan);
  };

  let syncing = false;
  let lastError;
  const reconcile = async () => {
    if (syncing) return;
    syncing = true;
    try {
      let query = client.from('dispatch_offers').select(offerFields);
      query = requestId ? query.eq('dispatch_request_id', requestId) : query.gte('updated_at', since);
      const { data, error } = await query.order('updated_at', { ascending: false }).limit(200);
      if (error) throw new Error(error.message);
      data.reverse().forEach(showOffer);
      if (key && !requestId) {
        const { data: scans, error: scanError } = await client.from('dispatch_scan_logs')
          .select('*').gte('created_at', since).order('created_at', { ascending: false }).limit(200);
        if (scanError) throw new Error(scanError.message);
        scans.reverse().forEach(showScan);
      }
      lastError = undefined;
    } catch (error) {
      if (error.message !== lastError) log('WATCH ERROR', error.message);
      lastError = error.message;
    } finally {
      syncing = false;
    }
  };

  if (key && !requestId) {
    channel
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'dispatch_scan_logs' }, ({ new: scan }) => showScan(scan))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'dispatch_requests' }, ({ new: request, eventType }) => {
        if (eventType === 'DELETE') return;
        log('REQUEST', `${request.id} | booking ${request.booking_id} | ${request.status} | wave ${request.current_wave}`);
        if (request.status === 'ACCEPTED') log('ASSIGNED', `${request.booking_id} | partner ${request.assigned_partner_id}`);
        if (eventType !== 'INSERT') return;
        void (async () => {
          const { data, error } = await client.from('bookings')
            .select('booking_number,total_amount,address:addresses(formatted_address,address_line1)')
            .eq('id', request.booking_id).single();
          if (error) log('BOOKING LOOKUP', error.message);
          else log('CUSTOMER ORDER', `${data.booking_number} | INR ${data.total_amount} | ${data.address?.formatted_address ?? data.address?.address_line1 ?? 'Address unavailable'}`);
        })().catch((error) => log('BOOKING LOOKUP', error.message));
      });
  }

  channel.on('postgres_changes', {
    event: '*', schema: 'public', table: 'dispatch_offers',
    ...(requestId ? { filter: `dispatch_request_id=eq.${requestId}` } : {}),
  }, ({ new: offer, eventType }) => {
    if (eventType !== 'DELETE') showOffer(offer);
  }).subscribe((status, error) => {
    log('REALTIME', `${status}${error ? ` | ${error.message}` : ''}`);
    if (status === 'SUBSCRIBED') void reconcile();
  });

  await reconcile();
  const timer = setInterval(reconcile, 5000);
  log('WATCH', 'Press Ctrl+C to stop.');
  await new Promise((resolve) => process.once('SIGINT', resolve));
  clearInterval(timer);
  stopPhoneMonitor?.();
  await client.removeChannel(channel);
}

async function triggerLiveDispatch() {
  const order = TEST_ORDER;
  log('TEST ORDER', `${order.serviceName} | ${order.address} | INR ${order.amount}`);
  const { data, error } = await db.client.rpc('place_instant_order_and_dispatch', {
    p_customer_id: order.customerId,
    p_service_id_or_slug: order.serviceSlug,
    p_service_name: order.serviceName,
    p_pickup_lat: order.lat,
    p_pickup_lng: order.lng,
    p_address_text: order.address,
    p_total_amount: order.amount,
    p_payment_method: 'INSTANT_CARD',
  });
  if (error || !data?.success) throw new Error(error?.message ?? data?.message ?? data?.error ?? 'Order creation failed');
  const dispatch = data.dispatch;
  log('BOOKING SAVED', `${data.booking_number} | ${data.booking_id}`);
  const key = process.env.DISPATCH_RADAR_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (key) {
    const client = createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
    const { data: scans, error: scanError } = await client.from('dispatch_scan_logs')
      .select('*').eq('booking_id', data.booking_id).order('wave_number');
    if (scanError) log('SCAN LOOKUP', scanError.message);
    else scans.forEach(printScan);
  }

  log('DISPATCH', `${dispatch?.diagnostic_code ?? 'No scan result'} | wave ${dispatch?.wave_number ?? '-'} | request ${dispatch?.dispatch_request_id ?? '-'}`);
  for (const target of dispatch?.partners_offered ?? []) {
    log('SELECTED', `${target.full_name} | ${target.score} pts | offer ${target.offer_id} | expires ${dispatch.expires_at}`);
  }
  if (dispatch?.partners_offered?.length) await startContinuousWatch(dispatch.dispatch_request_id);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--fleet')) return printFleetStatus();
  if (args.some((arg) => ['--watch', '-w', '--monitor'].includes(arg))) return startContinuousWatch();
  if (args.some((arg) => ['--trigger', '-t'].includes(arg))) return triggerLiveDispatch();

  const cli = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      console.log('\nSERVENTICA DISPATCH RADAR\n[1] Place a live test order (Helping Hand)\n[2] Watch live dispatch\n[3] Show fleet GPS and heartbeat\n[4] Set test partner online at the test GPS\n[5] Set test partner offline\n[0] Exit');
      const choice = (await cli.question('Select an option: ')).trim();
      if (choice === '0') return;
      if (choice === '1' || choice === '2') {
        cli.close();
        return choice === '1' ? triggerLiveDispatch() : startContinuousWatch();
      }
      try {
        if (choice === '3') await printFleetStatus();
        if (choice === '4' || choice === '5') {
          const online = choice === '4';
          const { data, error } = await db.client.rpc('rpc_set_partner_duty_status', {
            p_partner_id: DEFAULTS.PRIMARY_PARTNER_ID,
            p_status: online ? 'AVAILABLE' : 'OFFLINE',
            p_latitude: online ? DEFAULTS.TEST_LAT : null,
            p_longitude: online ? DEFAULTS.TEST_LNG : null,
          });
          if (error || !data?.success) throw new Error(error?.message ?? data?.message ?? 'Duty sync failed');
          log('TEST PRESENCE', data.status);
        }
      } catch (error) {
        log('ERROR', error.message);
      }
    }
  } finally {
    cli.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    log('ERROR', error.message);
    process.exitCode = 1;
  });
}
