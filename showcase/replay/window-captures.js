import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

function captures(dir) {
  const manifest = readFileSync(join(dir, 'capture.jsonl'), 'utf8').trimEnd()
  return manifest ? manifest.split('\n').map(line => JSON.parse(line)) : []
}

export function assertNoStaleTokens(earlier, later) {
  const earlierIds = new Set(earlier.flatMap(capture =>
    [capture.requestTokenId, ...(capture.issuedTokenIds ?? [])].filter(Boolean)))
  for (const {requestTokenId, seq, tag} of later) {
    if (earlierIds.has(requestTokenId)) {
      throw new Error(`STALE SESSION: pass 2 capture ${seq} (${tag}) used a token from pass 1`)
    }
  }
}

export function assertCoverage(entries) {
  const keys = new Set(entries.map(({key}) => key))
  if (keys.size < 50) throw new Error(`Insufficient coverage: pass 1 captured ${keys.size} distinct keys, expected at least 50`)
  const successful = entries.filter(({status}) => status >= 200 && status < 300)
  for (const prefix of [
    'POST /xrpc/com.atproto.server.createSession anon ',
    'GET /xrpc/app.bsky.feed.getTimeline auth ',
    'GET /xrpc/app.bsky.actor.searchActorsTypeahead ',
  ]) {
    if (!successful.some(({key}) => key.startsWith(prefix))) {
      throw new Error(`Insufficient coverage: pass 1 has no successful ${prefix.trim()} capture`)
    }
  }
  console.log(`Pass 1 captured ${keys.size} distinct keys including session, timeline and typeahead`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, pass1, pass2] = process.argv.slice(2)
    if (command === 'coverage' && pass1) assertCoverage(captures(pass1))
    else if (command === 'no-stale-tokens' && pass1 && pass2) {
      assertNoStaleTokens(captures(pass1), captures(pass2))
      console.log('No pass 1 token was used in pass 2')
    } else throw new Error('Expected coverage <pass1> or no-stale-tokens <pass1> <pass2>')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
