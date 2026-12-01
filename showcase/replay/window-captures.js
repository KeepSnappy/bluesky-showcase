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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, pass1, pass2] = process.argv.slice(2)
    if (command !== 'no-stale-tokens') throw new Error('Expected no-stale-tokens <pass1> <pass2>')
    assertNoStaleTokens(captures(pass1), captures(pass2))
    console.log('No pass 1 token was used in pass 2')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
