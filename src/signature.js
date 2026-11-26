// Web Bot Auth (HTTP Message Signatures, RFC 9421): records that a request carries
// signature headers. It does NOT verify them, so `verified` is always false and the
// Signature-Agent value is only the sender's claim. It never affects `verdict`.
export function signatureInfo(headers) {
  if (!headers.get('signature') || !headers.get('signature-input')) return null
  const agent = headers.get('signature-agent')
  return { present: true, verified: false, claimedAgent: agent ? agent.slice(0, 200) : null }
}
