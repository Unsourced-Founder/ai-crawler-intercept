// `npm test` — offline. `npm run test:feeds` fetches every published feed.
import assert from 'node:assert/strict'
import { BOTS, matchBot } from '../src/bots.js'
import { signatureInfo } from '../src/signature.js'
import { verify, fetchRanges, parseCidr } from '../src/verify.js'

const live = process.argv.includes('--feeds')
const answers = {}
let down = new Set()
if (!live) {
  globalThis.fetch = async (url) => {
    const u = new URL(url)
    if (down.has(url) || down.has(u.hostname)) return new Response('', { status: 503 })
    if (u.hostname === 'cloudflare-dns.com') {
      const a = answers[`${u.searchParams.get('name')} ${u.searchParams.get('type')}`]
      return Response.json(a ? { Status: 0, Answer: [{ data: a }] } : { Status: 3 })
    }
    return Response.json({ prefixes: [{ ipv4Prefix: '192.0.2.0/24' }, { ipv6Prefix: '2001:db8::/32' }] })
  }
}

if (live) {
  const urls = [...new Set(BOTS.flatMap((b) => b.ranges))]
  for (const url of urls) {
    const nets = await fetchRanges(url)
    assert.ok(nets && nets.length, `feed failed: ${url}`)
    console.log(String(nets.length).padStart(5), url)
  }
  console.log(`${urls.length} feeds OK`)
  assert.equal(await verify('66.249.66.1', matchBot('Googlebot')), 'verified')
  assert.equal(await verify('192.0.2.1', matchBot('Googlebot')), 'impostor')
  assert.equal(await verify('192.0.2.1', matchBot('GPTBot')), 'impostor')
  console.log('live verify OK')
} else {
  // Failed-feed case first, while the range cache is empty.
  const notebook = matchBot('Google-NotebookLM')
  down = new Set([notebook.ranges[1]])
  assert.equal(await verify('198.51.100.1', notebook), 'unverifiable')
  down = new Set()

  for (const b of BOTS) assert.equal(matchBot(`Mozilla/5.0 (compatible; ${b.ua}/1.0)`)?.ua, b.ua)
  assert.equal(matchBot('meta-externalagent/1.1')?.ua, 'Meta-ExternalAgent')
  assert.equal(matchBot('Google-Extended'), null)
  assert.equal(matchBot('Applebot-Extended/1.0'), null)
  assert.equal(matchBot('Mozilla/5.0 Chrome/130'), null)

  assert.equal(parseCidr('1.2.3.4/33'), null)
  assert.equal(parseCidr('2001:db8::/32').bits, 128)

  const gpt = matchBot('GPTBot')
  assert.equal(await verify('192.0.2.9', gpt), 'verified')
  assert.equal(await verify('2001:db8::1', gpt), 'verified')
  assert.equal(await verify('198.51.100.1', gpt), 'impostor')
  assert.equal(await verify('198.51.100.1', matchBot('Bytespider')), 'unverifiable')
  assert.equal(await verify('not-an-ip', gpt), 'unverifiable')

  const amazon = matchBot('Amazonbot')
  answers['1.100.51.198.in-addr.arpa PTR'] = 'a.crawl.amazonbot.amazon.'
  answers['a.crawl.amazonbot.amazon A'] = '198.51.100.1'
  assert.equal(await verify('198.51.100.1', amazon), 'verified')
  assert.equal(await verify('198.51.100.2', amazon), 'impostor')
  down = new Set(['cloudflare-dns.com'])
  assert.equal(await verify('198.51.100.2', amazon), 'unverifiable')

  assert.equal(signatureInfo(new Headers()), null)
  assert.deepEqual(
    signatureInfo(new Headers({ signature: 'a', 'signature-input': 'b', 'signature-agent': '"https://example.com"' })),
    { present: true, verified: false, claimedAgent: '"https://example.com"' },
  )
  console.log(`offline tests OK (${BOTS.length} crawlers)`)
}
