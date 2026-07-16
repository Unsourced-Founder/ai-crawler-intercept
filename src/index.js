// ai-crawler-intercept — a transparent Cloudflare Worker that detects AI crawlers at the
// edge, proves each one's identity with forward-confirmed reverse DNS, and logs the verdict.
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

// Reverse an IPv4 address into its in-addr.arpa PTR name. (IPv6 verification is left as
// an extension — most AI-crawler traffic today is IPv4; see README.)
function ptrName(ip) {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  return `${parts.reverse().join('.')}.in-addr.arpa`
}

// Forward-confirmed reverse DNS: the IP's PTR must resolve to a host under one of the
// operator's domains, AND that host must forward-resolve back to the same IP.
// Returns "verified" | "impostor" | "unverifiable".
async function verify(ip, bot) {
  if (!bot.rdns || bot.rdns.length === 0) return 'unverifiable' // no rDNS footprint to check
  const rev = ptrName(ip)
  if (!rev) return 'unverifiable'

  const hosts = await dohJson(rev, 'PTR')
  if (!hosts || hosts.length === 0) return 'impostor' // claims a bot with rDNS, but has none
  const host = hosts[0]

  const ownedByOperator = bot.rdns.some((suffix) => host.endsWith(suffix))
  if (!ownedByOperator) return 'impostor' // PTR points at someone else's domain

  const forward = await dohJson(host, 'A')
  if (!forward || !forward.includes(ip)) return 'impostor' // PTR not confirmed by forward lookup
  return 'verified'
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
      // Verify without delaying the response: attach the DNS work to ctx.waitUntil.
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
