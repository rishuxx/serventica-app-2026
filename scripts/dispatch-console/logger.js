/**
 * SERVENTICA DISPATCH CONSOLE — Colorized Terminal Logger
 * Uses standard ANSI escape codes for zero-dependency universal terminal support
 */

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',

  // Foregrounds
  black: '\x1b[30m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',

  // Brights
  brightRed: '\x1b[91m',
  brightGreen: '\x1b[92m',
  brightYellow: '\x1b[93m',
  brightBlue: '\x1b[94m',
  brightMagenta: '\x1b[95m',
  brightCyan: '\x1b[96m',
  brightWhite: '\x1b[97m',

  // Backgrounds
  bgBlue: '\x1b[44m',
  bgMagenta: '\x1b[45m',
  bgDarkGray: '\x1b[100m'
};

function timestamp() {
  const d = new Date();
  const pad = (n, s = 2) => String(n).padStart(s, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

const logger = {
  header(title) {
    const bar = '═'.repeat(64);
    console.log(`\n${ANSI.brightCyan}${bar}${ANSI.reset}`);
    console.log(`${ANSI.brightCyan}  ⚡ SERVENTICA DISPATCH CONSOLE — ${ANSI.bold}${title.toUpperCase()}${ANSI.reset}`);
    console.log(`${ANSI.brightCyan}${bar}${ANSI.reset}\n`);
  },

  subheader(title) {
    console.log(`\n${ANSI.bold}${ANSI.brightYellow}▸ ${title}${ANSI.reset}`);
  },

  step(num, title) {
    const divider = '─'.repeat(60);
    console.log(`\n${ANSI.brightCyan}${divider}${ANSI.reset}`);
    console.log(`${ANSI.bold}${ANSI.brightCyan}  TEST ${num}: ${title.toUpperCase()}${ANSI.reset}`);
    console.log(`${ANSI.brightCyan}${divider}${ANSI.reset}`);
  },

  pass(name, detail = '') {
    console.log(`  ${ANSI.brightGreen}${ANSI.bold}✔ [PASS]${ANSI.reset} ${ANSI.green}${name}${ANSI.reset} ${ANSI.dim}${detail}${ANSI.reset}`);
  },

  fail(name, detail = '') {
    console.log(`  ${ANSI.brightRed}${ANSI.bold}✖ [FAIL]${ANSI.reset} ${ANSI.red}${name}${ANSI.reset} ${ANSI.yellow}${detail}${ANSI.reset}`);
  },

  info(msg, detail = '') {
    console.log(`${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.blue}[INFO]${ANSI.reset} ${msg} ${ANSI.dim}${detail}${ANSI.reset}`);
  },

  order(orderId, msg) {
    console.log(`${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightMagenta}${ANSI.bold}[ORDER ${orderId}]${ANSI.reset} ${msg}`);
  },

  search(msg) {
    console.log(`${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightCyan}[SEARCH]${ANSI.reset} ${msg}`);
  },

  scan(msg) {
    console.log(`${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.cyan}[SCAN]${ANSI.reset} ${msg}`);
  },

  check(partnerName, msg) {
    console.log(`${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.dim}[CHECK]${ANSI.reset} ${partnerName}: ${msg}`);
  },

  eligible(partnerName, distanceKm, score) {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightGreen}${ANSI.bold}[ELIGIBLE]${ANSI.reset} ` +
      `${ANSI.green}✔ ${partnerName}${ANSI.reset} ` +
      `| Dist: ${ANSI.bold}${distanceKm} km${ANSI.reset} | Score: ${ANSI.bold}${score} pts${ANSI.reset}`
    );
  },

  reject(partnerName, reason, extra = '') {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightRed}[REJECT]${ANSI.reset} ` +
      `${ANSI.red}✖ ${partnerName}${ANSI.reset} ` +
      `→ ${ANSI.yellow}${reason}${ANSI.reset} ${ANSI.dim}${extra}${ANSI.reset}`
    );
  },

  rank(rankNum, partnerName, score) {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.magenta}[RANK #${rankNum}]${ANSI.reset} ` +
      `${ANSI.bold}${partnerName}${ANSI.reset} (Score: ${score})`
    );
  },

  offer(partnerName, offerId, ttlSeconds) {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightYellow}${ANSI.bold}[OFFER DISPATCHED]${ANSI.reset} ` +
      `Offer ${offerId.substring(0, 8)} sent to ${ANSI.bold}${partnerName}${ANSI.reset} (TTL: ${ttlSeconds}s)`
    );
  },

  accept(partnerName, bookingNumber) {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightGreen}${ANSI.bold}[OFFER ACCEPTED]${ANSI.reset} ` +
      `Partner ${ANSI.bold}${partnerName}${ANSI.reset} atomically claimed booking ${ANSI.bold}${bookingNumber}${ANSI.reset}`
    );
  },

  declined(partnerName, reason) {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.yellow}[OFFER DECLINED]${ANSI.reset} ` +
      `Partner ${partnerName} rejected offer: ${reason}`
    );
  },

  expired(offerId) {
    console.log(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.red}[OFFER EXPIRED]${ANSI.reset} ` +
      `Offer ${offerId.substring(0, 8)} timed out`
    );
  },

  wave(waveNum, radiusMeters) {
    console.log(
      `\n${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.bgBlue}${ANSI.white} WAVE ${waveNum} ESCALATION ${ANSI.reset} ` +
      `Expanding search radius to ${ANSI.bold}${radiusMeters / 1000} km${ANSI.reset}`
    );
  },

  success(msg) {
    console.log(`${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightGreen}${ANSI.bold}[SUCCESS]${ANSI.reset} ${msg}`);
  },

  error(msg, err) {
    console.error(
      `${ANSI.dim}[${timestamp()}]${ANSI.reset} ${ANSI.brightRed}${ANSI.bold}[ERROR]${ANSI.reset} ${msg}`,
      err ? `${ANSI.red}${err.message || JSON.stringify(err)}${ANSI.reset}` : ''
    );
  },

  table(rows, headers) {
    if (!rows || rows.length === 0) {
      console.log(`${ANSI.dim}  (No rows returned)${ANSI.reset}`);
      return;
    }

    const colWidths = headers.map(h => h.label.length);
    rows.forEach(row => {
      headers.forEach((h, i) => {
        const val = String(row[h.key] ?? '');
        if (val.length > colWidths[i]) colWidths[i] = Math.min(val.length, 36);
      });
    });

    const formatRow = (cols) => cols.map((c, i) => String(c).padEnd(colWidths[i])).join(' │ ');
    const line = colWidths.map(w => '─'.repeat(w)).join('─┼─');

    console.log(`  ${ANSI.bold}${formatRow(headers.map(h => h.label))}${ANSI.reset}`);
    console.log(`  ${ANSI.dim}${line}${ANSI.reset}`);

    rows.forEach(r => {
      const formatted = headers.map(h => {
        const val = String(r[h.key] ?? '');
        return val.length > 36 ? val.substring(0, 33) + '...' : val;
      });
      console.log(`  ${formatRow(formatted)}`);
    });
    console.log('');
  }
};

module.exports = logger;
