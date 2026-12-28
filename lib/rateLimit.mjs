// Bounded fixed-window per-IP rate limiter for /api/mcp.
// Groups IPv6 addresses by /64 network and IPv4-mapped IPv6 addresses to IPv4.

const DEFAULT_LIMIT = 60;
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_ADDRESSES = 10_000;
const IPV4_IN_IPV6 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;
const NETWORK_GROUPS = 4;
const ADDRESS_GROUPS = 8;

export function networkOf(address) {
  const embedded = IPV4_IN_IPV6.exec(address);
  if (embedded || !address.includes(':')) {
    return embedded ? embedded[1] : address;
  }
  const [head, tail] = address.toLowerCase().split('::');
  const first = head ? head.split(':') : [];
  const last = tail ? tail.split(':') : [];
  const skipped = tail === undefined ? 0 : ADDRESS_GROUPS - first.length - last.length;
  const groups = [...first, ...new Array(Math.max(skipped, 0)).fill('0'), ...last];
  return groups.slice(0, NETWORK_GROUPS).map((group) => group.replace(/^0+(?=.)/, '')).join(':');
}

export function createRateLimit({
  limit = DEFAULT_LIMIT,
  windowMs = DEFAULT_WINDOW_MS,
  maxAddresses = DEFAULT_MAX_ADDRESSES,
} = {}) {
  const windows = new Map();
  const secondsLeft = (entry, now) => Math.ceil((entry.start + windowMs - now) / 1000);

  function dropEnded(now) {
    for (const [network, entry] of windows) {
      if (now - entry.start < windowMs) {
        return;
      }
      windows.delete(network);
    }
  }

  return function take(address, now = Date.now()) {
    dropEnded(now);
    const network = networkOf(address);
    const entry = windows.get(network);
    if (entry) {
      entry.count += 1;
      return { ok: entry.count <= limit, retryAfterSeconds: secondsLeft(entry, now) };
    }
    if (windows.size >= maxAddresses) {
      const [oldest] = windows.values();
      return { ok: false, retryAfterSeconds: secondsLeft(oldest, now) };
    }
    windows.set(network, { start: now, count: 1 });
    return { ok: true, retryAfterSeconds: 0 };
  };
}

export function visitorAddress(headers, trustedHeader = 'x-real-ip') {
  return headers.get(trustedHeader)?.trim() || 'unknown';
}

export function tooManyRequests(retryAfterSeconds) {
  return Response.json(
    { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Too many requests, retry later.' } },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  );
}
