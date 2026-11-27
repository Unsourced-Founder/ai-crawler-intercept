# ai-crawler-intercept

**A transparent Cloudflare Worker that detects AI crawlers at the edge, checks each one's claimed identity against published IP ranges or forward-confirmed reverse DNS, and logs the verdict.** (v1.2.2)

It does **not** block anything. A line in your logs that says `GPTBot` or `PerplexityBot` isn't proof an AI read your page — a user-agent is just a string anyone can send. This Worker turns that claim into evidence: it checks the request against the operator's real network identity and records whether the crawler was **verified**, an **impostor**, or **unverifiable** — then gets out of the way and passes the request through untouched.

Drop it in front of your site and read the logs. That's it.

---

## Why

- **AI crawlers don't run JavaScript**, so Google Analytics and tag-based tools never see them. The only honest record is your server/edge logs.
- **User-agents are trivially spoofed.** If you trust the label, you can end up counting fakes as real AI interest.
- **The verdict lives in the network, not the log line.** Published IP ranges and forward-confirmed reverse DNS (FCrDNS) let you check the claim.

## What it does

For every request it recognises as an AI crawler, it emits one JSON log line:

```json
{
  "ts": "2026-07-16T14:02:11.000Z",
  "ip": "66.249.66.1",
  "operator": "Google",
  "crawler": "Googlebot",
  "kind": "search",
  "path": "/pricing",
  "verdict": "verified"
}
```

`verdict` is one of:

- **`verified`** — proven either by the operator's **published IP ranges** (the request IP falls inside their authoritative CIDR list) or by **forward-confirmed reverse DNS** (rDNS resolves to the operator *and* forward-confirms back to the same IP).
- **`impostor`** — the request failed the checks this Worker has for that crawler: the IP is not in any of its configured published range lists (all of which were read in full), or, for crawlers also checked by reverse DNS, the DNS record is missing, points at someone else's domain, or fails forward confirmation. It is a strong signal, not proof: published lists and DNS records can lag.
- **`unverifiable`** — this Worker has no published range or rDNS suffix for the crawler (e.g. `Bytespider`, the Meta and xAI crawlers), a feed could not be fetched or fully read, or a reverse DNS lookup failed or could not be completed (even if the IP is outside the published ranges). Amazonbot, and `Claude-User` requests whose user agent mentions `claude-code`, can be `verified` or `unverifiable` but are never called `impostor`.

`kind` tells you *why* the bot came: `train` (model training and related crawling), `search` (indexes for a search or answer engine), `user` (fetched live for a person), `ads` (ad page checks), `scrape` (bulk data collection) or `unknown`.

## Quick start

```bash
git clone https://github.com/Unsourced-Founder/ai-crawler-intercept
cd ai-crawler-intercept
npm install
npx wrangler login
```

Add your route in `wrangler.toml`:

```toml
routes = [{ pattern = "example.com/*", zone_name = "example.com" }]
```

Deploy and watch the verdicts stream in:

```bash
npm run deploy
npm run tail
```

To ship the verdicts somewhere permanent (a database, a Slack webhook, your own ingest), set `LOG_WEBHOOK` in `wrangler.toml` and each verdict is POSTed to it as JSON.

## How verification works

`verify()` in [`src/verify.js`](src/verify.js) tries two independent proofs, whichever the operator supports. Both run in `ctx.waitUntil()`, so they never add latency to the response.

**1. Published IP ranges.** Many operators publish the exact CIDRs their crawlers fetch from as JSON (`{"prefixes":[{"ipv4Prefix":"…"}]}`). The Worker fetches that list live (cached at the edge), then checks the request IP against it with IPv4/IPv6 CIDR maths. An IP **inside** a cleanly-fetched, authoritative list is proof; an IP **outside** all of that crawler's lists is an impostor (except for crawlers that are never accused). If any of those feeds can't be fetched or fully read, absence from the others proves nothing, so the request is not called an impostor.

**2. Forward-confirmed reverse DNS**, over DNS-over-HTTPS, so it needs no special runtime:

1. **Reverse:** look up the `PTR` record for the crawler's IP.
2. **Ownership:** the resulting hostname must end in one of the operator's published rDNS suffixes (e.g. Googlebot → `.googlebot.com`).
3. **Forward-confirm:** resolve that hostname's `A` record and require the original IP back. A `PTR` record alone is attacker-controllable, so it's never trusted on its own.

Any single `verified` wins. Otherwise a failed check from either path is an `impostor`, unless a range feed was unavailable or partly unreadable, a reverse DNS lookup failed or could not be completed, or the crawler is one that is never accused; then it is `unverifiable`.

## Coverage

37 crawlers, listed in [`src/bots.js`](src/bots.js), using 17 published IP range feeds.

| Proof | Crawlers |
|---|---|
| Published IP ranges | GPTBot, OAI-SearchBot, ChatGPT-User, OAI-AdsBot, ClaudeBot, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, CCBot, Google-CloudVertexBot, Google-Agent, Google-GeminiNotebook, Google-NotebookLM, Google-Read-Aloud, DuckAssistBot, MistralAI-User |
| Ranges and rDNS | Googlebot, GoogleOther, Bingbot, Applebot |
| rDNS only, never called impostor | Amazonbot |
| Detected only (always `unverifiable`) | Meta-ExternalAgent, Meta-ExternalFetcher, Meta-WebIndexer, Meta-ExternalAds, GrokBot, xAI-Grok, Grok-DeepSearch, Bytespider, cohere-ai, Diffbot, YouBot, omgilibot, PetalBot, Timpibot, BrightBot |

**`Google-Extended` and `Applebot-Extended` are not listed.** They are robots.txt control tokens, not crawlers with their own user agent, so a request claiming to be one is not logged as that crawler. Manage them in `robots.txt`.

### Web Bot Auth

If a request carries `Signature` and `Signature-Input` headers, the log line gets `"webBotAuth": {"present": true, "verified": false, "claimedAgent": "…"}`, even when the user-agent matches no crawler (those lines have `crawler: null`). **The signature is not verified**: anyone can send these headers, and they never change `verdict`.

**Known limitations:**
- Range verification covers IPv4 and IPv6; rDNS verification is IPv4 only. An IPv6 client is not checked by reverse DNS, so it is judged on ranges alone: outside a fully read list it is an `impostor` (except for crawlers that are never accused), and for an rDNS-only crawler it stays `unverifiable`.
- A failed feed fetch or DNS resolver error never produces an `impostor` verdict.
- The crawler list and feeds are a snapshot (checked 26 November 2026). Operators add, move and rename them.

## Testing

```bash
npm test             # offline: matching, range parsing, verdicts
npm run test:feeds   # fetches every published feed
```

## Contributing

Add an operator or crawler to `src/bots.js` with a link to the operator's own documentation, or wire up IP-range verification. Keep it honest: we only claim what the network can prove.

---

## Want the full picture, not just your own edge?

This Worker shows you which AI crawlers hit **your** site. It can't show you whether those crawls turned into **citations** — whether ChatGPT, Perplexity, Gemini or Claude actually named you in an answer, and whether a competitor was named instead.

That's what [**Unsourced**](https://unsourced.app) does: it runs the questions your buyers ask across major AI assistants, captures the answers and citations, and also checks the identity of the AI crawlers that visit your site. If this tool is useful, that's the next layer up.

## License

MIT © 2026 [Unsourced](https://unsourced.app)
