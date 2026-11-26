// ai-crawler-intercept — a transparent Cloudflare Worker that detects AI crawlers at the
// edge, checks each one's claimed identity, and logs the verdict.
//
// Two independent proofs, whichever the operator supports (see verify.js):
//   1. Published IP ranges — a request IP inside the operator's live-fetched list is
//      verified; outside every one of its lists it is an impostor
//      (with exceptions: see verify.js and bots.js).
//   2. Forward-confirmed reverse DNS (FCrDNS).
//
// It does NOT block anything. Route it in front of your site (see README) and read the
// logs with `wrangler tail`, or forward them to your own endpoint with LOG_WEBHOOK.
//
// Built by the team at Unsourced (https://unsourced.app).

import { matchBot } from './bots.js'
import { verify } from './verify.js'
import { signatureInfo } from './signature.js'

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
    const bot = matchBot(request.headers.get('user-agent') || '')
    const signature = signatureInfo(request.headers)

    // Signed agents may use a browser-like User-Agent, so a signature alone is logged too.
    if (bot || signature) {
      const ip = request.headers.get('cf-connecting-ip') || ''
      const entry = {
        ts: new Date().toISOString(),
        ip,
        operator: bot ? bot.op : null,
        crawler: bot ? bot.ua : null,
        kind: bot ? bot.kind : null,
        path: new URL(request.url).pathname,
        verdict: 'unverifiable',
        ...(signature && { webBotAuth: signature }),
      }
      // Verify without delaying the response: attach the DNS / range work to waitUntil.
      const check = bot ? verify(ip, bot) : Promise.resolve('unverifiable')
      ctx.waitUntil(
        check.then((verdict) => {
          entry.verdict = verdict
          return log(env, entry)
        }),
      )
    }

    // Transparent pass-through. This tool observes; it never blocks.
    return fetch(request)
  },
}
