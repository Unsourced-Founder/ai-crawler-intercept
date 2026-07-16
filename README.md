# ai-crawler-intercept

**A transparent Cloudflare Worker that detects AI crawlers at the edge, proves each one's identity with forward-confirmed reverse DNS, and logs the verdict.**

It does **not** block anything. A line in your logs that says `GPTBot` or `PerplexityBot` isn't proof an AI read your page — a user-agent is just a string anyone can send. This Worker turns that claim into evidence: it checks the request against the operator's real network identity and records whether the crawler was **verified**, an **impostor**, or **unverifiable** — then gets out of the way and passes the request through untouched.

Drop it in front of your site and read the logs. That's it.

---

## Why

- **AI crawlers don't run JavaScript**, so Google Analytics and tag-based tools never see them. The only honest record is your server/edge logs.
- **User-agents are trivially spoofed.** In field research across monitored sites, ~5.4% of "AI crawler" traffic was an impostor — a spoofed user-agent from an IP the operator never published. If you trust the label, you're counting fakes as real AI interest.
- **The verdict lives in the network, not the log line.** Published IP ranges and forward-confirmed reverse DNS (FCrDNS) turn a claim into a fact.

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

- **`verified`** — the IP's reverse DNS resolves to the operator's domain *and* that hostname forward-resolves back to the same IP (FCrDNS passes).
- **`impostor`** — a positive contradiction: no reverse DNS, or it points at someone else's domain, or the forward lookup doesn't confirm it.
- **`unverifiable`** — the operator publishes no reverse-DNS footprint to check against (see [Coverage](#coverage)). Never treated as an impostor.

`kind` tells you *why* the bot came: `train` (feeds a model), `search` (indexes for a citable answer engine), or `user` (fetched live for someone's prompt). `search` and `user` are the stronger "you can be cited now" signals.

## Quick start

```bash
git clone https://github.com/<your-org>/ai-crawler-intercept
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

`verify()` in [`src/index.js`](src/index.js) does forward-confirmed reverse DNS over DNS-over-HTTPS, so it needs no special runtime:

1. **Reverse:** look up the `PTR` record for the crawler's IP.
2. **Ownership:** the resulting hostname must end in one of the operator's published rDNS suffixes (e.g. Googlebot → `.googlebot.com`).
3. **Forward-confirm:** resolve that hostname's `A` record and require the original IP back. A `PTR` record alone is attacker-controllable, so it's never trusted on its own.

All three must pass for `verified`. The DNS work runs in `ctx.waitUntil()`, so it never adds latency to the response.

## Coverage

The crawler list lives in [`src/bots.js`](src/bots.js) with a source for each entry. Some operators verify cleanly by rDNS (Googlebot, Bingbot, Applebot, PerplexityBot). Others — OpenAI's `GPTBot`, Anthropic's `ClaudeBot` — publish **authoritative IP ranges as JSON** instead of rDNS; for those, this v1 reports `unverifiable` and the entry carries the `ranges` URL so you can add a range check. That's a great first PR.

**Known limitations (honest ones):**
- IPv4 only for now (IPv6 PTR reversal is a TODO).
- rDNS-based verification only in v1; IP-range checking is documented but not yet built in.
- The bot list is a snapshot — operators add and rename crawlers. PRs with a citation are welcome.

## Contributing

Add an operator or crawler to `src/bots.js` with a link to the operator's own documentation, or wire up IP-range verification. Keep it honest: we only claim what the network can prove.

---

## Want the full picture, not just your own edge?

This Worker shows you which AI crawlers hit **your** site. It can't show you whether those crawls turned into **citations** — whether ChatGPT, Perplexity, Gemini or Claude actually named you in an answer, and whether a competitor was named instead.

That's what [**Unsourced**](https://unsourced.app) does: it runs the questions your buyers ask across every major assistant, captures each answer and citation, and ties it back to a verified crawl — the same identity check this Worker does, applied across every engine, on a schedule. If this tool is useful, that's the next layer up.

## License

MIT © 2026 [Unsourced](https://unsourced.app) — the evidence layer for AI search.
