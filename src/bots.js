// Known AI crawler user-agents and the public proof each operator offers.
//
// `ua`     — case-insensitive substring matched against the User-Agent header.
// `op`     — the operator (for logging / display).
// `kind`   — "train" (model training and related crawling), "search" (indexes for a
//            search or answer engine), "user" (fetched live for a person), "ads"
//            (ad page checks), "scrape" (bulk data collection), "unknown".
// `rdns`   — hostname suffixes used for forward-confirmed reverse DNS (FCrDNS).
// `ranges` — the operator's published crawler IP ranges as JSON
//            ({"prefixes":[{"ipv4Prefix"|"ipv6Prefix":"…"}]}).
//
// `neverAccuse` — we can confirm this crawler but cannot rule a request out, so a
//            failed check is "unverifiable", never "impostor".
// A crawler with neither `rdns` nor `ranges` is always logged as "unverifiable".
// Corrections and additions with a link to the operator's own docs are welcome.

const openai = (f) => [`https://openai.com/${f}.json`]
const google = (f) => `https://developers.google.com/static/crawling/ipranges/${f}.json`
const ANTHROPIC = ['https://claude.com/crawling/bots.json']
const PERPLEXITY = ['https://www.perplexity.ai/perplexitybot.json', 'https://www.perplexity.ai/perplexity-user.json']
const GOOGLE_CRAWLERS = [google('common-crawlers'), google('special-crawlers')]
const GOOGLE_FETCHERS = [google('user-triggered-fetchers-google'), google('user-triggered-fetchers')]
const GOOGLE_RDNS = ['.googlebot.com', '.google.com']

const bot = (ua, op, kind, ranges = [], rdns = [], opts = {}) =>
  ({ ua, op, kind, ranges, rdns, ...opts })

export const BOTS = [
  bot('ChatGPT-User',          'OpenAI',       'user',    openai('chatgpt-user')),
  bot('OAI-SearchBot',         'OpenAI',       'search',  openai('searchbot')),
  bot('OAI-AdsBot',            'OpenAI',       'ads',     openai('adsbot')),
  bot('GPTBot',                'OpenAI',       'train',   openai('gptbot')),
  bot('ClaudeBot',             'Anthropic',    'train',   ANTHROPIC),
  bot('Claude-SearchBot',      'Anthropic',    'search',  ANTHROPIC),
  bot('Claude-User',           'Anthropic',    'user',    ANTHROPIC),
  bot('PerplexityBot',         'Perplexity',   'search',  PERPLEXITY),
  bot('Perplexity-User',       'Perplexity',   'user',    PERPLEXITY),
  bot('CCBot',                 'Common Crawl', 'train',   ['https://index.commoncrawl.org/ccbot.json']),
  bot('Googlebot',             'Google',       'search',  GOOGLE_CRAWLERS, GOOGLE_RDNS),
  bot('GoogleOther',           'Google',       'train',   GOOGLE_CRAWLERS, GOOGLE_RDNS),
  bot('Google-CloudVertexBot', 'Google',       'train',   GOOGLE_CRAWLERS),
  bot('Google-Agent',          'Google',       'user',    [google('user-triggered-agents')]),
  bot('Google-GeminiNotebook', 'Google',       'user',    GOOGLE_FETCHERS),
  bot('Google-NotebookLM',     'Google',       'user',    GOOGLE_FETCHERS),
  bot('Google-Read-Aloud',     'Google',       'user',    GOOGLE_FETCHERS),
  bot('Bingbot',               'Microsoft',    'search',  ['https://www.bing.com/toolbox/bingbot.json'], ['.search.msn.com']),
  bot('Applebot',              'Apple',        'search',  ['https://search.developer.apple.com/applebot.json'], ['.applebot.apple.com']),
  // Genuine Amazonbot addresses do not all pass reverse DNS.
  bot('Amazonbot',             'Amazon',       'train',   [], ['.crawl.amazonbot.amazon'], { neverAccuse: true }),
  bot('DuckAssistBot',         'DuckDuckGo',   'user',    ['https://duckduckgo.com/duckassistbot.json']),
  bot('MistralAI-User',        'Mistral',      'user',    ['https://mistral.ai/mistralai-user-ips.json']),
  bot('Meta-ExternalAgent',    'Meta',         'train'),
  bot('Meta-ExternalFetcher',  'Meta',         'user'),
  bot('Meta-WebIndexer',       'Meta',         'search'),
  bot('Meta-ExternalAds',      'Meta',         'ads'),
  bot('Grok-DeepSearch',       'xAI',          'unknown'),
  bot('xAI-Grok',              'xAI',          'unknown'),
  bot('GrokBot',               'xAI',          'unknown'),
  bot('Bytespider',            'ByteDance',    'scrape'),
  bot('cohere-ai',             'Cohere',       'train'),
  bot('Diffbot',               'Diffbot',      'scrape'),
  bot('YouBot',                'You.com',      'search'),
  bot('omgilibot',             'Webz.io',      'scrape'),
  bot('PetalBot',              'Huawei',       'scrape'),
  bot('Timpibot',              'Timpi',        'scrape'),
  bot('BrightBot',             'Bright Data',  'scrape'),
]

// robots.txt control tokens, not crawlers: no real request carries them. They are
// stripped before matching so "Applebot-Extended" is not counted as "Applebot".
const ROBOTS_ONLY = /(google|applebot)-extended/g

// Match a User-Agent string to a known crawler (or null).
export function matchBot(ua) {
  if (!ua) return null
  const lower = ua.toLowerCase().replace(ROBOTS_ONLY, '')
  const found = BOTS.find((b) => lower.includes(b.ua.toLowerCase())) || null
  // Claude Code fetches from the user's own machine, outside Anthropic's ranges.
  if (found?.ua === 'Claude-User' && lower.includes('claude-code')) {
    return { ...found, neverAccuse: true }
  }
  return found
}
