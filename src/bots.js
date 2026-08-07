// Known AI crawler user-agents and how to verify each operator's identity.
//
// `ua`     — case-insensitive substring matched against the User-Agent header.
// `op`     — the operator (for logging / display).
// `kind`   — "train" (feeds a model), "search" (indexes for a citable answer engine),
//            or "user" (fetched live in response to a user's prompt).
// `rdns`   — hostname suffixes the operator's crawlers reverse-resolve to. When present,
//            we can prove identity with forward-confirmed reverse DNS (FCrDNS).
// `ranges` — URLs where the operator publishes its authoritative crawler IP ranges as
//            JSON (Google-style schema: {"prefixes":[{"ipv4Prefix"|"ipv6Prefix":"…"}]}).
//            OpenAI and Anthropic publish NO usable rDNS, so ranges are the only way to
//            verify GPTBot / ClaudeBot. When a request IP falls inside a live-fetched
//            range that is proof of identity; outside a complete published list it is an
//            impostor. See verify() in index.js.
//
// This list is intentionally conservative and sourced from each operator's own docs.
// PRs adding operators (with a citation) are welcome.

export const BOTS = [
  { ua: 'GPTBot',          op: 'OpenAI',       kind: 'train',  rdns: [],                                     ranges: ['https://openai.com/gptbot.json'] },
  { ua: 'OAI-SearchBot',   op: 'OpenAI',       kind: 'search', rdns: [],                                     ranges: ['https://openai.com/searchbot.json'] },
  { ua: 'ChatGPT-User',    op: 'OpenAI',       kind: 'user',   rdns: [],                                     ranges: ['https://openai.com/chatgpt-user.json'] },
  // Anthropic reversed its "no published ranges" stance in 2026 and now serves one
  // combined feed for ClaudeBot, Claude-User and Claude-SearchBot.
  { ua: 'ClaudeBot',       op: 'Anthropic',    kind: 'train',  rdns: [],                                     ranges: ['https://claude.com/crawling/bots.json'] },
  { ua: 'Claude-User',     op: 'Anthropic',    kind: 'user',   rdns: [],                                     ranges: ['https://claude.com/crawling/bots.json'] },
  { ua: 'PerplexityBot',   op: 'Perplexity',   kind: 'search', rdns: ['.perplexity.ai', '.perplexity.com'], ranges: ['https://www.perplexity.ai/perplexitybot.json'] },
  { ua: 'Perplexity-User', op: 'Perplexity',   kind: 'user',   rdns: ['.perplexity.ai', '.perplexity.com'], ranges: ['https://www.perplexity.ai/perplexity-user.json'] },
  // Google & Apple verify cleanly by rDNS; their published ranges are added as a
  // belt-and-braces second path so a real bot still verifies when rDNS is flaky.
  { ua: 'Googlebot',       op: 'Google',       kind: 'search', rdns: ['.googlebot.com', '.google.com'],     ranges: ['https://developers.google.com/static/crawling/ipranges/common-crawlers.json'] },
  { ua: 'Google-Extended', op: 'Google',       kind: 'train',  rdns: ['.googlebot.com', '.google.com'],     ranges: [] },
  { ua: 'Bingbot',         op: 'Microsoft',    kind: 'search', rdns: ['.search.msn.com'],                   ranges: [] },
  { ua: 'Amazonbot',       op: 'Amazon',       kind: 'train',  rdns: ['.crawl.amazonbot.amazon'],           ranges: [] },
  { ua: 'Applebot',        op: 'Apple',        kind: 'search', rdns: ['.applebot.apple.com'],               ranges: ['https://search.developer.apple.com/applebot.json'] },
  { ua: 'Bytespider',      op: 'ByteDance',    kind: 'train',  rdns: [],                                     ranges: [] },
  { ua: 'CCBot',           op: 'Common Crawl', kind: 'train',  rdns: [],                                     ranges: [] },
]

// Match a User-Agent string to a known crawler (or null).
export function matchBot(ua) {
  if (!ua) return null
  const lower = ua.toLowerCase()
  return BOTS.find((b) => lower.includes(b.ua.toLowerCase())) || null
}
