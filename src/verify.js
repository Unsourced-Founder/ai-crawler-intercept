// Identity checks: published IP ranges and forward-confirmed reverse DNS.

const DOH = 'https://cloudflare-dns.com/dns-query'
const DNS_TYPE = { A: 1, PTR: 12 }
const MAX_PTR_HOSTS = 5

async function dohJson(name, type) {
  const url = `${DOH}?name=${encodeURIComponent(name)}&type=${type}`
  const res = await fetch(url, { headers: { accept: 'application/dns-json' } })
  if (!res.ok) return null
  const data = await res.json()
  if (data.Status !== 0 && data.Status !== 3) return null // resolver error (3 = no such name)
  // The answer section can also carry CNAMEs on the way to the record we asked for.
  return (data.Answer || [])
    .filter((a) => a.type === DNS_TYPE[type])
    .map((a) => (a.data || '').replace(/\.$/, '').toLowerCase())
}

// ── IP / CIDR maths (IPv4 + IPv6, as BigInt) ─────────────────────────────────
// An address is { bits: 32|128, v: BigInt }; a network adds a prefix length.

function parseIp(ip) {
  if (!ip) return null
  if (ip.includes(':')) {
    const v = v6ToBigInt(ip)
    return v === null ? null : { bits: 128, v }
  }
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let v = 0n
  for (const o of parts) {
    const x = Number(o)
    if (!/^\d{1,3}$/.test(o) || x > 255) return null
    v = (v << 8n) | BigInt(x)
  }
  return { bits: 32, v }
}

function v6ToBigInt(ip) {
  const pct = ip.indexOf('%') // strip any zone id
  if (pct !== -1) ip = ip.slice(0, pct)
  let hextets
  if (ip.includes('::')) {
    if (ip.indexOf('::') !== ip.lastIndexOf('::')) return null // only one "::" allowed
    const [head, tail] = ip.split('::')
    const h = head ? head.split(':') : []
    const t = tail ? tail.split(':') : []
    const missing = 8 - (h.length + t.length)
    if (missing < 1) return null
    hextets = [...h, ...Array(missing).fill('0'), ...t]
  } else {
    hextets = ip.split(':')
  }
  if (hextets.length !== 8) return null
  let v = 0n
  for (const hx of hextets) {
    if (!/^[0-9a-f]{1,4}$/i.test(hx)) return null
    v = (v << 16n) | BigInt(parseInt(hx, 16))
  }
  return v
}

export function parseCidr(cidr) {
  const slash = cidr.indexOf('/')
  const addr = slash === -1 ? cidr : cidr.slice(0, slash)
  const a = parseIp(addr)
  if (!a) return null
  const len = slash === -1 ? String(a.bits) : cidr.slice(slash + 1)
  const prefix = Number(len)
  // An empty or zero length would match every address.
  if (!/^\d{1,3}$/.test(len) || prefix < 1 || prefix > a.bits) return null
  return { bits: a.bits, base: a.v, prefix }
}

function ipInCidr(addr, net) {
  if (addr.bits !== net.bits) return false
  const shift = BigInt(net.bits - net.prefix)
  return (addr.v >> shift) === (net.base >> shift)
}

// ── Published IP-range verification ──────────────────────────────────────────
// Fetch an operator's published ranges JSON (cached per isolate AND at the CF edge),
// parse it into networks. Returns null on any failure — we never adjudicate against a
// list we couldn't fetch.

const RANGE_TTL_MS = 12 * 60 * 60 * 1000 // operators refresh on the order of hours/days
const rangeCache = new Map() // url -> { expires, nets }

export async function fetchRanges(url) {
  const now = Date.now()
  const hit = rangeCache.get(url)
  if (hit && hit.expires > now) return hit.nets
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': 'ai-crawler-intercept (+https://github.com/Unsourced-Founder/ai-crawler-intercept)' },
      cf: { cacheTtl: RANGE_TTL_MS / 1000, cacheEverything: true },
    })
    if (!res.ok) return null
    const raw = await res.json()
    const nets = []
    let partial = false
    for (const entry of raw.prefixes || []) {
      const cidr = entry?.ipv4Prefix || entry?.ipv6Prefix || entry?.ipPrefix
      const net = typeof cidr === 'string' ? parseCidr(cidr) : null
      if (net) nets.push(net)
      else partial = true
    }
    // An empty parse means the feed shape changed — treat as unfetchable, not "block
    // everything". Don't cache it, so we retry next request rather than serving [].
    if (nets.length === 0) return null
    // A list we could only partly read can confirm an address but not rule one out.
    nets.partial = partial
    if (!partial) rangeCache.set(url, { expires: now + RANGE_TTL_MS, nets })
    return nets
  } catch (_) {
    return null // network / JSON failure — can't adjudicate by range
  }
}

// 'in'  — IP is inside a live, authoritative published range (proof of identity)
// 'out' — every list for this crawler fetched cleanly and the IP was in none of them
// 'unfetchable' — a list was missing or partly unreadable, so absence decides nothing
async function checkRanges(addr, urls) {
  let allLive = true
  for (const url of urls) {
    const nets = await fetchRanges(url)
    if (nets === null) {
      allLive = false
      continue
    }
    if (nets.some((n) => ipInCidr(addr, n))) return 'in'
    if (nets.partial) allLive = false
  }
  return allLive ? 'out' : 'unfetchable'
}

// Reverse an IPv4 address into its in-addr.arpa PTR name. (IPv6 rDNS verification is
// left as an extension — most AI-crawler traffic today is IPv4; see README. IPv6 is
// still covered by range verification above.)
function ptrName(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  return `${parts.reverse().join('.')}.in-addr.arpa`
}

// Forward-confirmed reverse DNS: the IP's PTR must resolve to a host under one of the
// operator's domains, AND that host must forward-resolve back to the same IP.
// Returns "verified", "impostor", "error" (a lookup failed or could not be completed, so
// nothing may be concluded) or "unchecked" (IPv6: this path does not apply).
// Caller guarantees bot.rdns is set.
async function fcrdns(ip, bot) {
  const rev = ptrName(ip)
  if (!rev) return 'unchecked' // e.g. an IPv6 client: leave it to range checks

  const hosts = await dohJson(rev, 'PTR')
  if (hosts === null) return 'error' // lookup failed: never accuse on that
  if (hosts.length === 0) return 'impostor' // claims a bot with rDNS, but has none
  const owned = hosts.filter((h) => bot.rdns.some((suffix) => h.endsWith(suffix)))
  if (owned.length === 0) return 'impostor' // PTR points at someone else's domain
  // Too many names to check them all: a miss would prove nothing.
  let undecided = owned.length > MAX_PTR_HOSTS

  for (const host of owned.slice(0, MAX_PTR_HOSTS)) {
    const forward = await dohJson(host, 'A')
    if (forward === null) undecided = true
    else if (forward.includes(ip)) return 'verified'
  }
  return undecided ? 'error' : 'impostor' // PTR not confirmed by forward lookup
}

// Combine both proofs. Any single "verified" wins; a positive contradiction from either
// path is an impostor; otherwise we can't say, and never accuse.
// A missing range list, a failed DNS lookup or a `neverAccuse` crawler can only end
// verified or unverifiable.
// Returns "verified" | "impostor" | "unverifiable".
export async function verify(ip, bot) {
  const addr = parseIp(ip)
  if (!addr) return 'unverifiable'

  // 1) Published IP ranges.
  let rangeResult = 'none'
  if (bot.ranges && bot.ranges.length) {
    rangeResult = await checkRanges(addr, bot.ranges)
    if (rangeResult === 'in') return 'verified'
  }

  // 2) Forward-confirmed reverse DNS.
  if (bot.rdns && bot.rdns.length) {
    const r = await fcrdns(ip, bot).catch(() => 'error')
    if (r === 'verified') return 'verified'
    // The address might have passed DNS, so a range miss alone must not accuse it.
    if (r === 'error') return 'unverifiable'
    if (r === 'impostor' && rangeResult !== 'unfetchable' && !bot.neverAccuse) return 'impostor'
    // otherwise fall through
  }

  // 3) An authoritative published list was fetched and the IP was absent from it.
  if (rangeResult === 'out' && !bot.neverAccuse) return 'impostor'

  return 'unverifiable'
}
