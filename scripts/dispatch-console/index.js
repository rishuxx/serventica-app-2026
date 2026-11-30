#!/usr/bin/env node
/**
 * SERVENTICA DISPATCH CONSOLE — Interactive Diagnostic CLI
 * Deep, comprehensive test suite for Partner Presence, Discovery,
 * Dispatch, Lifecycle, Cancellation, and Concurrency.
 */

const readline = require('readline');
const runner = require('./runner');
const db = require('./database');
const logger = require('./logger');
const { DEFAULTS } = require('./config');

const args = process.argv.slice(2);
const modeArg = args.find(a => a.startsWith('--mode='));
const selectedMode = modeArg ? modeArg.split('=')[1].toLowerCase() : null;

const statusArg = args.find(a => a.startsWith('--status=') || a.startsWith('--set-status='));
const targetStatus = statusArg ? statusArg.split('=')[1].toUpperCase() : null;

const partnerArg = args.find(a => a.startsWith('--partner='));
const targetPartner = partnerArg ? partnerArg.split('=')[1].toLowerCase() : 'kushi';

const latArg = args.find(a => a.startsWith('--lat='));
const lngArg = args.find(a => a.startsWith('--lng='));

async function setPartnerStatus(status, partnerKey = 'kushi', customLat = null, customLng = null) {
  const isRajesh = partnerKey.includes('rajesh');
  const partnerId = isRajesh ? DEFAULTS.SECONDARY_PARTNER_ID : DEFAULTS.PRIMARY_PARTNER_ID;
  const partnerName = isRajesh ? 'Rajesh Kumar' : 'Kushi';

  const normalizedStatus = status === 'ONLINE' ? 'AVAILABLE' : status;
  const lat = normalizedStatus === 'OFFLINE' ? null : (customLat ?? DEFAULTS.TEST_LAT);
  const lng = normalizedStatus === 'OFFLINE' ? null : (customLng ?? DEFAULTS.TEST_LNG);

  logger.header(`Partner Status Update: ${partnerName} -> ${normalizedStatus}`);
  logger.info(`Sending duty status RPC to Supabase backend...`);

  try {
    const res = await db.setPartnerDutyStatus(partnerId, normalizedStatus, lat, lng, 10);
    if (!res?.success) {
      logger.error('Failed to update status:', res?.message || res?.error);
      return;
    }

    const effectiveStatus = res.status || normalizedStatus;
    const isAvailable = effectiveStatus === 'AVAILABLE';
    const isBusy = effectiveStatus === 'BUSY';
    const isOffline = effectiveStatus === 'OFFLINE';

    console.log('\n\x1b[36m╔═══════════════════════════════════════════════════════════════╗\x1b[0m');
    console.log(`\x1b[36m║\x1b[0m   \x1b[1m\x1b[32m✔ PARTNER DUTY STATUS UPDATED SUCCESSFULLY\x1b[0m                 \x1b[36m║\x1b[0m`);
    console.log('\x1b[36m╠═══════════════════════════════════════════════════════════════╣\x1b[0m');
    console.log(`\x1b[36m║\x1b[0m   Partner Name    : \x1b[1m${partnerName.padEnd(41)}\x1b[0m\x1b[36m║\x1b[0m`);
    console.log(`\x1b[36m║\x1b[0m   Partner ID      : \x1b[2m${partnerId.padEnd(41)}\x1b[0m\x1b[36m║\x1b[0m`);
    
    let statusColored = effectiveStatus;
    if (isAvailable) statusColored = `\x1b[1m\x1b[92m${effectiveStatus} (Online & Accepting Orders)\x1b[0m`;
    else if (isBusy) statusColored = `\x1b[1m\x1b[93m${effectiveStatus} (On-Job / Capacity Full)\x1b[0m`;
    else statusColored = `\x1b[1m\x1b[91m${effectiveStatus} (Disconnected from Radar)\x1b[0m`;
    
    console.log(`\x1b[36m║\x1b[0m   Duty Status     : ${statusColored.padEnd(50)}\x1b[36m║\x1b[0m`);
    console.log(`\x1b[36m║\x1b[0m   Active Workload : ${String(res.active_orders || 0).padEnd(41)}\x1b[36m║\x1b[0m`);
    console.log(`\x1b[36m║\x1b[0m   GPS Coordinates : ${(lat && lng ? `${lat}, ${lng}` : 'MISSING (OFFLINE)').padEnd(41)}\x1b[36m║\x1b[0m`);
    console.log(`\x1b[36m║\x1b[0m   Synced At       : ${(new Date().toLocaleTimeString()).padEnd(41)}\x1b[36m║\x1b[0m`);
    console.log('\x1b[36m╚═══════════════════════════════════════════════════════════════╝\x1b[0m\n');
  } catch (err) {
    logger.error('Database RPC error:', err);
  }
}

async function main() {
  // If direct status command flag passed: e.g. --status=ONLINE or --status=OFFLINE
  if (targetStatus) {
    const lat = latArg ? parseFloat(latArg.split('=')[1]) : null;
    const lng = lngArg ? parseFloat(lngArg.split('=')[1]) : null;
    await setPartnerStatus(targetStatus, targetPartner, lat, lng);
    process.exit(0);
  }

  if (selectedMode) {
    switch (selectedMode) {
      case 'all':
      case 'full':
      case 'suite':
        await runner.runComprehensiveSuite();
        break;
      case 'audit':
        await runner.runAudit();
        break;
      case 'online':
      case 'discovery':
        await runner.runOnlineDiscovery();
        break;
      case 'offline':
        await runner.runOfflineScenario();
        break;
      case 'outofrange':
      case 'range':
        await runner.runOutOfRangeScenario();
        break;
      case 'busy':
      case 'capacity':
        await runner.runBusyCapacityScenario();
        break;
      case 'ranking':
      case 'score':
        await runner.runRankingScoreScenario();
        break;
      case 'live':
        await runner.runLiveDispatch(true);
        break;
      case 'decline':
      case 'wave':
        await runner.runLiveDispatch(false);
        break;
      case 'cancel':
      case 'cancellation':
        await runner.runCustomerCancellationScenario();
        break;
      case 'concurrency':
      case 'race':
        await runner.runConcurrencyTest();
        break;
      case 'monitor':
      case 'watch':
        await runner.runMonitor();
        break;
      default:
        console.log(`Unknown mode: ${selectedMode}.`);
        console.log('Available modes: all, monitor, audit, discovery, offline, outofrange, busy, ranking, live, decline, cancel, concurrency');
    }
    process.exit(0);
  }

  // Interactive Menu Loop
  showMenu();
}

function showMenu() {
  console.clear();
  console.log('\x1b[36m╔════════════════════════════════════════════════════════════════════════════╗\x1b[0m');
  console.log('\x1b[36m║\x1b[0m             \x1b[1m\x1b[33m⚡ SERVENTICA REAL-TIME DISPATCH DIAGNOSTIC CONSOLE\x1b[0m             \x1b[36m║\x1b[0m');
  console.log('\x1b[36m╠════════════════════════════════════════════════════════════════════════════╣\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [A] \x1b[1m\x1b[92mRUN ALL 10 TESTS SEQUENTIALLY (Comprehensive Master Suite)\x1b[0m            \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [M] \x1b[1m\x1b[96mLIVE REALTIME PIPELINE MONITOR (Watch live mobile app events)\x1b[0m      \x1b[36m║\x1b[0m');
  console.log('\x1b[36m╠────────────────────────────────────────────────────────────────────────────╣\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [S] \x1b[1m\x1b[93mSet Duty Status Directly\x1b[0m (Toggle ONLINE / OFFLINE / BUSY)              \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [1] \x1b[32mSystem & Presence Audit\x1b[0m (Check online/offline partners)                \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [2] \x1b[34mOnline Partner Discovery\x1b[0m (In-radius candidate scan & scoring)          \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [3] \x1b[31mOffline Partner Exclusion\x1b[0m (Assert explicit PARTNER_OFFLINE)             \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [4] \x1b[33mOut-of-Range Rejection\x1b[0m (Mussoorie 22 km > 5 km radius)                 \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [5] \x1b[35mBusy Workload & Capacity Full\x1b[0m (Prevent double-booking while on job)    \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [6] \x1b[36m5-Factor Ranking & Score\x1b[0m (Proximity, rating, completion formula)       \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [7] \x1b[32mLive Dispatch & Lifecycle\x1b[0m (Order -> Offer -> Accept -> OTP -> Done)    \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [8] \x1b[33mPartner Decline & Wave 2\x1b[0m (Decline -> 8 km radius auto-expansion)        \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [9] \x1b[31mCustomer Cancellation\x1b[0m (Customer cancels -> offers auto-revoked)        \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [10] \x1b[35mAtomic Concurrency Race\x1b[0m (Dual simultaneous accept row-lock)          \x1b[36m║\x1b[0m');
  console.log('\x1b[36m║\x1b[0m  [0]  \x1b[2mExit\x1b[0m                                                                  \x1b[36m║\x1b[0m');
  console.log('\x1b[36m╚════════════════════════════════════════════════════════════════════════════╝\x1b[0m');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  rl.question('\n\x1b[1mSelect an option [A, S, or 0-10]: \x1b[0m', async (ans) => {
    rl.close();
    const choice = ans.trim().toUpperCase();

    try {
      if (choice === 'S') {
        await promptSetStatus();
        return;
      } else if (choice === 'M' || choice === 'MONITOR' || choice === 'WATCH') {
        await runner.runMonitor();
        return;
      } else if (choice === 'A' || choice === 'ALL') {
        await runner.runComprehensiveSuite();
      } else if (choice === '1') {
        await runner.runAudit();
      } else if (choice === '2') {
        await runner.runOnlineDiscovery();
      } else if (choice === '3') {
        await runner.runOfflineScenario();
      } else if (choice === '4') {
        await runner.runOutOfRangeScenario();
      } else if (choice === '5') {
        await runner.runBusyCapacityScenario();
      } else if (choice === '6') {
        await runner.runRankingScoreScenario();
      } else if (choice === '7') {
        await runner.runLiveDispatch(true);
      } else if (choice === '8') {
        await runner.runLiveDispatch(false);
      } else if (choice === '9') {
        await runner.runCustomerCancellationScenario();
      } else if (choice === '10') {
        await runner.runConcurrencyTest();
      } else if (choice === '0') {
        console.log('\nExiting Dispatch Console. Goodbye!\n');
        process.exit(0);
      } else {
        console.log('\nInvalid choice. Please select A, S, or 0 to 10.');
      }
    } catch (err) {
      logger.error('Execution error:', err);
    }

    promptReturnToMenu();
  });
}

function promptReturnToMenu() {
  const waitRl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  waitRl.question('\nPress ENTER to return to menu...', () => {
    waitRl.close();
    showMenu();
  });
}

async function promptSetStatus() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  rl.question('\nTarget Status [1=AVAILABLE/ONLINE, 2=OFFLINE, 3=BUSY]: ', async (ans) => {
    rl.close();
    const c = ans.trim();
    let st = 'AVAILABLE';
    if (c === '2') st = 'OFFLINE';
    else if (c === '3') st = 'BUSY';

    await setPartnerStatus(st, 'kushi');
    promptReturnToMenu();
  });
}

main().catch(err => {
  logger.error('Fatal initialization error:', err);
  process.exit(1);
});
