// catches: unstable record bytes, rkeys and feed timestamps across Showcase resets
import assert from 'node:assert/strict'
import {mock} from 'node:test'

import {
  assureValidCreationOp,
  assureValidSig,
  cidForLex,
  cidForRawBytes,
  createOp,
  lexParse,
  type LexValue,
  Secp256k1Keypair,
  type TestNetwork,
} from '../../dev-env/showcase-deps.ts'
import {seed} from './seed.ts'
import {normalize} from './snapshot.ts'

const service = 'http://localhost:3000'

type SeedWrite = {
  repo: string
  collection: string
  rkey: string
  record: {createdAt?: string; [key: string]: LexValue | undefined}
}

type PlcOperation = Awaited<ReturnType<typeof createOp>>['op']

async function buildRecords(now: number) {
  const handles = new Map<string, string>()
  const records = new Map<string, {cid: string; timestamp?: number}>()
  const timestamps = new Map<string, string>()
  const rotation = await Secp256k1Keypair.create()
  const operations = new Map<string, PlcOperation>()
  const pds = {
    url: service,
    ctx: {
      cfg: {service: {publicUrl: service}},
      plcRotationKey: rotation,
      plcClient: {
        async sendOperation(did: string, op: PlcOperation) {
          const previous = operations.get(did)
          if (previous) {
            assert.equal(op.prev, (await cidForLex(previous)).toString())
            await assureValidSig(previous.rotationKeys, op)
          } else {
            await assureValidCreationOp(did, op)
          }
          operations.set(did, op)
        },
      },
      actorStore: {
        async create(did: string, signingKey: Secp256k1Keypair) {
          const op = operations.get(did)
          assert(op?.prev, 'Complete PLC key rotation before creating the repo')
          assert.deepEqual(op.rotationKeys, [rotation.did()])
          assert.equal(op.verificationMethods.atproto, signingKey.did())
          assert.equal(op.services.atproto_pds.endpoint, service)
        },
        async transact() {
          return {cid: 'mock-repo-cid', rev: 'mock-repo-rev'}
        },
      },
      accountManager: {
        async normalizeAndValidateHandle(handle: string) {
          return handle
        },
        async createAccountAndSession({did, handle}: {did: string; handle: string}) {
          return session(did, handle)
        },
      },
      sequencer: {async sequenceAccountCreation() {}},
    },
  }

  function session(did: string, handle: string) {
    handles.set(did, handle)
    return {did, handle, accessJwt: 'mock-access', refreshJwt: 'mock-refresh'}
  }

  mock.timers.enable({apis: ['Date'], now})
  const fetch = mock.method(globalThis, 'fetch', async (...args: Parameters<typeof globalThis.fetch>) => {
    const request = new Request(...args)
    const url = new URL(request.url)
    assert.equal(url.origin, service)
    switch (url.pathname) {
      case '/xrpc/com.atproto.server.createAccount': {
        // Reproduce the pinned PDS's random PLC genesis if the seed uses ordinary signup.
        const {handle} = await request.json() as {handle: string}
        const signingKey = await Secp256k1Keypair.create()
        const {did} = await createOp({
          handle,
          pds: service,
          signingKey: signingKey.did(),
          rotationKeys: [rotation.did()],
          signer: rotation,
        })
        return Response.json(session(did, handle))
      }
      case '/xrpc/com.atproto.repo.uploadBlob': {
        const bytes = new Uint8Array(await request.arrayBuffer())
        const cid = await cidForRawBytes(bytes)
        return Response.json({blob: {
          $type: 'blob',
          ref: {$link: cid.toString()},
          mimeType: request.headers.get('content-type'),
          size: bytes.length,
        }})
      }
      case '/xrpc/com.atproto.repo.getRecord':
        return Response.json({error: 'RecordNotFound'}, {status: 400})
      case '/xrpc/com.atproto.repo.putRecord':
      case '/xrpc/com.atproto.repo.createRecord': {
        const {repo, collection, rkey, record} = lexParse<SeedWrite>(await request.text())
        const handle = handles.get(repo)
        assert(handle, `Unexpected repository ${repo}`)
        assert(rkey, `Missing rkey for ${handle}/${collection}`)
        const key = `${handle}/${collection}/${rkey}`
        assert(!records.has(key), `Duplicate record ${key}`)
        let timestamp: number | undefined
        if (record.createdAt !== undefined || collection !== 'app.bsky.actor.profile') {
          timestamp = Date.parse(record.createdAt ?? '')
          assert(Number.isFinite(timestamp), `Invalid sort timestamp for ${key}`)
          // Posts and replies from different authors share timeline, thread and search order.
          const timeline = collection === 'app.bsky.feed.post' || collection === 'app.bsky.feed.repost'
          const timeKey = `${timeline ? 'timeline' : collection}/${timestamp}`
          assert(!timestamps.has(timeKey),
            `Duplicate sort timestamp ${record.createdAt} for ${timestamps.get(timeKey)} and ${key}`)
          timestamps.set(timeKey, key)
        }
        const cid = (await cidForLex(record)).toString()
        records.set(key, {cid, timestamp})
        return Response.json({uri: `at://${repo}/${collection}/${rkey}`, cid})
      }
      case '/xrpc/app.bsky.actor.putPreferences':
        return new Response(null, {status: 200})
      default:
        throw new Error(`Unexpected seed request ${url.pathname}`)
    }
  })
  try {
    await seed({pds, processAll: async () => {}} as unknown as TestNetwork)
    return {handles, records}
  } finally {
    fetch.mock.restore()
    mock.timers.reset()
  }
}

export async function checkSeed() {
  const first = await buildRecords(Date.UTC(2026, 0, 1))
  const second = await buildRecords(Date.UTC(2026, 0, 2))
  assert(first.records.size > 0, 'Seed produced no records')
  assert.deepEqual([...first.records.keys()], [...second.records.keys()], 'Seed rkeys changed')
  const changes = [...first.records].flatMap(([key, {cid, timestamp}]) => {
    const other = second.records.get(key)
    return cid === other?.cid ? [] : [`${key} (${timestamp}): ${cid} != ${other?.cid}`]
  })
  assert.equal(changes.length, 0, `Seed record CIDs changed:\n${changes.join('\n')}`)
  assert.deepEqual(first.handles, second.handles, 'Seed account DIDs changed')
  const timedRecord = [...first.records].find(([, value]) => value.timestamp !== undefined)
  assert(timedRecord, 'Seed produced no time-ordered records')
  const [key, record] = timedRecord
  const [handle, collection, rkey] = key.split('/')
  const actor = [...first.handles].find(([, name]) => name === handle)
  assert(actor, `Missing seed actor ${handle}`)
  const [did] = actor
  const cursor = `${record.timestamp}__${record.cid}`
  const content = {
    did,
    handle,
    cid: record.cid,
    uri: `at://${did}/${collection}/${rkey}`,
    cursor,
    startCursor: cursor,
  }
  assert.deepEqual(
    normalize({...content, indexedAt: 'index time', createdAt: 'account time'}, {actorDids: new Set([did])}),
    {...content, indexedAt: '<server timestamp>', createdAt: '<server timestamp>'},
    'Snapshot normalization must preserve content identifiers and cursors',
  )
  const post = {record: {createdAt: 'post time'}}
  assert.deepEqual(normalize(post, {actorDids: new Set([did])}), post)
  console.log(`PASS: ${first.records.size} seed record CIDs match and sort timestamps are unique`)
}

if (import.meta.main) await checkSeed()
