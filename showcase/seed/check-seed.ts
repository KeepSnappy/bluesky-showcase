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
import {PROFILE_HANDLE, seed, THREAD_ROOT_RANK} from './seed.ts'
import {assertPostDates, normalize} from './snapshot.ts'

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
  const records = new Map<string, {uri: string; cid: string; timestamp: number}>()
  const timestamps = new Map<string, string>()
  const followed = new Set<string>()
  const topLevelPosts: {uri: string; repo: string; timestamp: number; media: boolean}[] = []
  const replies: {handle: string; timestamp: number}[] = []
  const rotation = await Secp256k1Keypair.create()
  const operations = new Map<string, PlcOperation>()
  const emails = new Map<string, string>()
  const confirmed = new Set<string>()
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
        async createAccountAndSession({did, handle, email}: {did: string; handle: string; email: string}) {
          emails.set(did, email)
          return session(did, handle)
        },
        async createEmailToken(did: string, purpose: string) {
          assert.equal(purpose, 'confirm_email')
          return `token-for-${did}`
        },
        async confirmEmail(did: string, email: string, token: string) {
          assert.equal(email, emails.get(did), `Confirm the address the account was created with (${did})`)
          assert.equal(token, `token-for-${did}`, 'Confirm with the token minted for this account')
          confirmed.add(did)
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
        if (collection === 'app.bsky.actor.profile') {
          assert(record.createdAt?.startsWith('2025-'), `Missing fixed 2025 profile date for ${handle}`)
        }
        const timestamp = Date.parse(record.createdAt ?? '')
        assert(Number.isFinite(timestamp), `Invalid sort timestamp for ${key}`)
        // Posts and replies from different authors share timeline, thread and search order.
        const timeline = collection === 'app.bsky.feed.post' || collection === 'app.bsky.feed.repost'
        const timeKey = `${timeline ? 'timeline' : collection}/${timestamp}`
        assert(!timestamps.has(timeKey),
          `Duplicate sort timestamp ${record.createdAt} for ${timestamps.get(timeKey)} and ${key}`)
        timestamps.set(timeKey, key)
        const cid = (await cidForLex(record)).toString()
        const uri = `at://${repo}/${collection}/${rkey}`
        records.set(key, {uri, cid, timestamp})
        if (collection === 'app.bsky.graph.follow' && typeof record.subject === 'string') {
          followed.add(record.subject)
        }
        if (collection === 'app.bsky.feed.post') {
          if (record.reply) {
            assert(!followed.has(repo), 'A newer reply could resurface the root in Following')
            replies.push({handle, timestamp})
          } else {
            topLevelPosts.push({uri, repo, timestamp, media: Boolean(record.embed)})
          }
        }
        return Response.json({uri, cid})
      }
      case '/xrpc/app.bsky.actor.putPreferences': {
        const {preferences} = await request.json() as {preferences: Record<string, unknown>[]}
        assert.deepEqual(
          preferences.find(pref => pref.$type === 'app.bsky.actor.defs#threadViewPref'),
          {
            $type: 'app.bsky.actor.defs#threadViewPref',
            sort: 'oldest',
            prioritizeFollowedUsers: false,
          },
        )
        return new Response(null, {status: 200})
      }
      default:
        throw new Error(`Unexpected seed request ${url.pathname}`)
    }
  })
  try {
    const {indexedUris, root} = await seed({pds, processAll: async () => {}} as unknown as TestNetwork)
    assert.deepEqual(Object.values(indexedUris).flat().sort(),
      [...records.values()].map(({uri}) => uri).sort(), 'AppView wait must cover every seeded record')
    const timeline = topLevelPosts.filter(({repo}) => followed.has(repo))
      .sort((a, b) => b.timestamp - a.timestamp)
    assert.equal(timeline[THREAD_ROOT_RANK - 1]?.uri, root.uri, 'Thread root moved in Following')
    const profile = timeline.filter(({repo}) => handles.get(repo) === PROFILE_HANDLE)
    const media = profile.filter(post => post.media)
    for (const [posts, firstKey] of [
      [timeline, '3lfiw5nzyq222'],
      [profile, '3lfiw4ubzk222'],
      [media, '3lfiw3n6si222'],
    ] as const) {
      assert.equal(posts[0]?.uri.split('/').at(-1), firstKey)
      assert.equal(posts.at(-1)?.uri.split('/').at(-1), '3lfiw3cp4c222')
    }
    replies.sort((a, b) => a.timestamp - b.timestamp)
    assert.equal(replies.at(-1)?.handle, 'quiet-orchard.test')
    // The app opens its "verify your email" sheet for any unconfirmed account.
    assert.deepEqual([...confirmed].sort(), [...handles.keys()].sort(),
      'Every fixture account, including the reader, must have a confirmed email')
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
  const timedRecord = [...first.records].find(([key]) => key.includes('/app.bsky.feed.post/'))
  assert(timedRecord, 'Seed produced no posts')
  const [key, record] = timedRecord
  const [handle] = key.split('/')
  const actor = [...first.handles].find(([, name]) => name === handle)
  assert(actor, `Missing seed actor ${handle}`)
  const [did] = actor
  const cursor = `${record.timestamp}__${record.cid}`
  const author = {
    did,
    handle,
    displayName: 'Showcase fixture',
    createdAt: '2025-01-01T00:00:00.000Z',
    avatar: 'http://localhost/avatar',
  }
  // PostFeedItem, PostControls and ThreadItemAnchor use the post's two dates.
  const date = '2025-01-12T00:00:01.000Z'
  const post = {
    cid: record.cid,
    uri: record.uri,
    indexedAt: date,
    record: {text: 'A fixture post', createdAt: date},
    author,
    replyCount: 20,
    repostCount: 0,
    likeCount: 0,
  }
  const rendered = {
    timeline: [{cursor, feed: [{post}]}],
    threadV2: {startCursor: cursor, thread: [{value: {post}}]},
    profile: {...author, indexedAt: author.createdAt, description: 'Fixture profile', banner: 'http://localhost/banner'},
  }
  assert.deepEqual(normalize(rendered), rendered,
    'Snapshot normalization must preserve rendered journey fields, identifiers and cursors')
  assertPostDates(rendered)
  assert.throws(
    () => assertPostDates({thread: {replies: [{post: {...post, indexedAt: '2026-11-29T00:00:00.000Z'}}]}}),
    /Post indexedAt differs from record.createdAt/,
  )
  console.log(`PASS: ${first.records.size} seed record CIDs match, timestamps are unique, Following root is #${THREAD_ROOT_RANK}, and snapshot mask and date checks pass`)
}

if (import.meta.main) await checkSeed()
