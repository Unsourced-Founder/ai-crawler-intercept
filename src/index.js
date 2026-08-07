// ai-crawler-intercept — a transparent Cloudflare Worker that detects AI crawlers at the
// edge, proves each one's identity, and logs the verdict.
//
// Two independent proofs, whichever the operator supports:
//   1. Published IP ranges — OpenAI, Anthropic (and others) publish the exact CIDRs their
//      crawlers fetch from as JSON. An IP inside a live-fetched, authoritative list is
//      proof; an IP outside a complete list is an impostor. This is the only way to verify
//      GPTBot / ClaudeBot, which expose no usable reverse DNS.
//   2. Forward-confirmed reverse DNS (FCrDNS) — for operators that publish an rDNS footprint
//      (Googlebot, Bingbot, Applebot, PerplexityBot).
//
// It does NOT block anything. It is an evidence tool: it tells you which AI bots really
// fetched your pages, and which are impostors wearing a spoofed user-agent. Route it in
// front of your site (see README) and read the logs with `wrangler tail`, or forward them
// to your own endpoint with the LOG_WEBHOOK var.
//
// Built by the team at Unsourced (https://unsourced.app) — the evidence layer for AI search.

import { matchBot } from './bots.js'

const DOH = 'https://cloudflare-dns.com/dns-query'

async function dohJson(name, type) {
  const url = `${DOH}?name=${encodeURIComponent(name)}&type=${type}`
  const res = await fetch(url, { headers: { accept: 'application/dns-json' } })
  if (!res.ok) return null
  const data = await res.json()
  return (data.Answer || []).map((a) => (a.data || '').replace(/\.$/, '').toLowerCase())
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
    if (!Number.isInteger(x) || x < 0 || x > 255) return null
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
    if (hx === '' || hx.length > 4) return null
    const x = parseInt(hx, 16)
    if (Number.isNaN(x) || x < 0 || x > 0xffff) return null
    v = (v << 16n) | BigInt(x)
  }
  return v
}

function parseCidr(cidr) {
  const slash = cidr.indexOf('/')
  const addr = slash === -1 ? cidr : cidr.slice(0, slash)
  const a = parseIp(addr)
  if (!a) return null
  const prefix = slash === -1 ? a.bits : Number(cidr.slice(slash + 1))
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > a.bits) return null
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
// list we couldn't fetch, so a real bot is never wrongly called an impostor.

const RANGE_TTL_MS = 12 * 60 * 60 * 1000 // operators refresh on the order of hours/days
const rangeCache = new Map() // url -> { expires, nets }

async function fetchRanges(url) {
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
    for (const entry of raw.prefixes || []) {
      const cidr = entry.ipv4Prefix || entry.ipv6Prefix || entry.ipPrefix
      if (!cidr) continue
      const net = parseCidr(cidr)
      if (net) nets.push(net)
    }
    // An empty parse means the feed shape changed — treat as unfetchable, not "block
    // everything". Don't cache it, so we retry next request rather than serving [].
    if (nets.length === 0) return null
    rangeCache.set(url, { expires: now + RANGE_TTL_MS, nets })
    return nets
  } catch (_) {
    return null // network / JSON failure — can't adjudicate by range
  }
}

// 'in'  — IP is inside a live, authoritative published range (proof of identity)
// 'out' — at least one list fetched cleanly and the IP was in none of them
// 'unfetchable' — no list could be fetched, so ranges can't decide anything
async function checkRanges(addr, urls) {
  let anyLive = false
  for (const url of urls) {
    const nets = await fetchRanges(url)
    if (nets === null) continue
    anyLive = true
    if (nets.some((n) => ipInCidr(addr, n))) return 'in'
  }
  return anyLive ? 'out' : 'unfetchable'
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
// Returns "verified" | "impostor" | "unverifiable". Caller guarantees bot.rdns is set.
async function fcrdns(ip, bot) {
  const rev = ptrName(ip)
  if (!rev) return 'unverifiable' // e.g. an IPv6 client — leave it to range checks

  const hosts = await dohJson(rev, 'PTR')
  if (!hosts || hosts.length === 0) return 'impostor' // claims a bot with rDNS, but has none
  const host = hosts[0]

  const ownedByOperator = bot.rdns.some((suffix) => host.endsWith(suffix))
  if (!ownedByOperator) return 'impostor' // PTR points at someone else's domain

  const forward = await dohJson(host, 'A')
  if (!forward || !forward.includes(ip)) return 'impostor' // PTR not confirmed by forward lookup
  return 'verified'
}

// Combine both proofs. Any single "verified" wins; a positive contradiction from either
// path is an impostor; otherwise we can't say, and never accuse.
// Returns "verified" | "impostor" | "unverifiable".
async function verify(ip, bot) {
  const addr = parseIp(ip)
  if (!addr) return 'unverifiable'

  // 1) Published IP ranges — the only proof for GPTBot / ClaudeBot, and a strong
  //    second opinion for everyone who publishes them.
  let rangeResult = 'none'
  if (bot.ranges && bot.ranges.length) {
    rangeResult = await checkRanges(addr, bot.ranges)
    if (rangeResult === 'in') return 'verified'
  }

  // 2) Forward-confirmed reverse DNS.
  if (bot.rdns && bot.rdns.length) {
    const r = await fcrdns(ip, bot)
    if (r === 'verified') return 'verified'
    if (r === 'impostor') return 'impostor'
    // 'unverifiable' → fall through
  }

  // 3) An authoritative published list was fetched and the IP was absent from it.
  if (rangeResult === 'out') return 'impostor'

  return 'unverifiable'
}

async function log(env, entry) {
  console.log(JSON.stringify(entry))
  if (env && env.LOG_WEBHOOK) {
    try {
      await fetch(env.LOG_WEBHOOK, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(entry),
      })
    } catch (_) { /* logging must never break the request */ }
  }
}

export default {
  async fetch(request, env, ctx) {
    const ua = request.headers.get('user-agent') || ''
    const bot = matchBot(ua)

    if (bot) {
      const ip = request.headers.get('cf-connecting-ip') || ''
      const entry = {
        ts: new Date().toISOString(),
        ip,
        operator: bot.op,
        crawler: bot.ua,
        kind: bot.kind,
        path: new URL(request.url).pathname,
        verdict: 'unverifiable',
      }
      // Verify without delaying the response: attach the DNS / range work to waitUntil.
      ctx.waitUntil(
        verify(ip, bot).then((verdict) => {
          entry.verdict = verdict
          return log(env, entry)
        }),
      )
    }

    // Transparent pass-through. This tool observes; it never blocks.
    return fetch(request)
  },
}
