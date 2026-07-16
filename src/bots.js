// Known AI crawler user-agents and how to verify each operator's identity.
//
// `ua`     — case-insensitive substring matched against the User-Agent header.
// `op`     — the operator (for logging / display).
// `kind`   — "train" (feeds a model), "search" (indexes for a citable answer engine),
//            or "user" (fetched live in response to a user's prompt).
// `rdns`   — hostname suffixes the operator's crawlers reverse-resolve to. When present,
//            we can prove identity with forward-confirmed reverse DNS (FCrDNS).
// `ranges` — URL where the operator publishes authoritative IP ranges (JSON). Some
//            operators (OpenAI, Anthropic, Perplexity) verify by published ranges rather
//            than rDNS; we surface the URL so you can add range checks (see README).
//
// This list is intentionally conservative and sourced from each operator's own docs.
// PRs adding operators (with a citation) are welcome.

export const BOTS = [
  { ua: 'GPTBot',          op: 'OpenAI',      kind: 'train',  rdns: [],                         ranges: 'https://openai.com/gptbot.json' },
  { ua: 'OAI-SearchBot',   op: 'OpenAI',      kind: 'search', rdns: [],                         ranges: 'https://openai.com/searchbot.json' },
  { ua: 'ChatGPT-User',    op: 'OpenAI',      kind: 'user',   rdns: [],                         ranges: 'https://openai.com/chatgpt-user.json' },
  { ua: 'ClaudeBot',       op: 'Anthropic',   kind: 'train',  rdns: [],                         ranges: 'https://docs.anthropic.com/claude/docs/ips' },
  { ua: 'Claude-User',     op: 'Anthropic',   kind: 'user',   rdns: [],                         ranges: '' },
  { ua: 'PerplexityBot',   op: 'Perplexity',  kind: 'search', rdns: ['.perplexity.ai', '.perplexity.com'], ranges: 'https://www.perplexity.ai/perplexitybot.json' },
  { ua: 'Perplexity-User', op: 'Perplexity',  kind: 'user',   rdns: ['.perplexity.ai', '.perplexity.com'], ranges: '' },
  { ua: 'Googlebot',       op: 'Google',      kind: 'search', rdns: ['.googlebot.com', '.google.com'], ranges: '' },
  { ua: 'Google-Extended', op: 'Google',      kind: 'train',  rdns: ['.googlebot.com', '.google.com'], ranges: '' },
  { ua: 'Bingbot',         op: 'Microsoft',   kind: 'search', rdns: ['.search.msn.com'],        ranges: '' },
  { ua: 'Amazonbot',       op: 'Amazon',      kind: 'train',  rdns: ['.crawl.amazonbot.amazon'], ranges: '' },
  { ua: 'Applebot',        op: 'Apple',       kind: 'search', rdns: ['.applebot.apple.com'],    ranges: '' },
  { ua: 'Bytespider',      op: 'ByteDance',   kind: 'train',  rdns: [],                         ranges: '' },
  { ua: 'CCBot',           op: 'Common Crawl', kind: 'train', rdns: [],                         ranges: '' },
]

// Match a User-Agent string to a known crawler (or null).
export function matchBot(ua) {
  if (!ua) return null
  const lower = ua.toLowerCase()
  return BOTS.find((b) => lower.includes(b.ua.toLowerCase())) || null
}
