// pins: deterministic Showcase data, lexicon-valid HTTP responses, and visible misses
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {on, once} from 'node:events'
import {readFileSync, readdirSync} from 'node:fs'
import {get} from 'node:http'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {text} from 'node:stream/consumers'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

import {jsonToLex, Lexicons} from '@atproto/lexicon'

import {buildSeed} from '../seed.js'
import {createMockServer} from '../server.js'

const lexiconDir = fileURLToPath(new URL('../../../lexicons/', import.meta.url))
const lexicons = new Lexicons(readdirSync(lexiconDir, {recursive: true})
  .filter(path => path.endsWith('.json'))
  .map(path => JSON.parse(readFileSync(join(lexiconDir, path), 'utf8'))))

async function runServer(server, check) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await check(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

async function getWithHeaders(url, headers) {
  const [response] = await once(get(url, {headers}), 'response')
  return {status: response.statusCode, raw: await text(response)}
}

async function xrpc(base, nsid, method = 'GET', body, options = {}) {
  const {params, headers} = options
  const path = params ? `${nsid}?${new URLSearchParams(params)}` : nsid
  const response = await fetch(`${base}/xrpc/${path}`, {
    method,
    body: body && JSON.stringify(body),
    headers: {
      ...(body && {'content-type': 'application/json'}),
      ...headers,
    },
  })
  const raw = await response.text()
  assert.equal(response.status, 200, `${nsid}: ${raw}`)
  assert.equal(response.headers.get('date'), null)
  if (!raw) {
    assert.equal(lexicons.getDef(nsid).output, undefined, nsid)
    return {raw}
  }
  const value = JSON.parse(raw)
  if (nsid !== '_health') lexicons.assertValidXrpcOutput(nsid, jsonToLex(value))
  return {raw, value}
}

test('seed reproduces journey records and adds deterministic filler at volume 400', () => {
  const seed = buildSeed()
  const larger = buildSeed(400)
  assert.equal(seed.users.length, 30)
  assert.equal(seed.follows.length, 4)
  assert.equal(seed.posts.length, 600)
  assert.equal(larger.posts.length, 1000)
  assert.deepEqual(larger.posts.slice(0, 600), seed.posts)
  assert.deepEqual(larger, buildSeed(400))
  assert.equal(new Set(larger.posts.map(post => post.uri)).size, 1000)

  const following = seed.posts.filter(post => seed.follows.some(follow => follow.subject === post.author.did))
  assert.equal(following.length, 80)
  assert.equal(following[0].rkey, '3lfiw3cp4c222')
  assert.equal(following.at(-1).rkey, '3lfiw5nzyq222')
  assert.equal(following.at(-28), seed.root)
  assert.equal(seed.root.rkey, '3lfiw4ubzk222')
  assert.equal(seed.replies.length, 20)
  assert.equal(seed.replies.at(-1).author.handle, 'quiet-orchard.test')
  assert.equal(seed.mediaPosts.length, 12)
  assert.equal(seed.mediaPosts.at(-1).rkey, '3lfiw3n6si222')
  assert.equal(seed.posts.filter(post => post.record.text.includes('lumenfern')).length, 20)
  for (const {record} of larger.posts) lexicons.assertValidRecord('app.bsky.feed.post', jsonToLex(record))
})

for (const volume of [undefined, 400]) {
  test(`session lexicons and byte stability at volume ${volume ?? 'default'}`, async () => {
    const publicOrigin = 'http://showcase.test:8787'
    const options = {volume, latency: 0, publicOrigin}
    const runs = []
    for (let run = 0; run < 2; run++) {
      await runServer(createMockServer(options), async base => {
        const session = await xrpc(base, 'com.atproto.server.createSession', 'POST', {
          identifier: 'showcase-reader.test',
          password: 'fixture-only',
        })
        const refresh = await xrpc(base, 'com.atproto.server.refreshSession', 'POST')
        const info = await xrpc(base, 'com.atproto.server.getSession')
        await xrpc(base, 'com.atproto.server.deleteSession', 'POST')
        assert.equal(refresh.raw, session.raw)
        assert.equal(info.value.accessJwt, undefined)
        assert.equal(info.value.emailConfirmed, true)
        assert.equal(info.value.handle, 'showcase-reader.test')
        const pds = info.value.didDoc.service.find(service => service.id === '#atproto_pds')
        assert.equal(pds.serviceEndpoint, publicOrigin)
        for (const token of [session.value.accessJwt, session.value.refreshJwt]) {
          const [, payload] = token.split('.')
          const claims = JSON.parse(Buffer.from(payload, 'base64url'))
          assert.equal(claims.sub, info.value.did)
          assert.equal(claims.exp, 4102444800)
        }
        runs.push([session.raw, refresh.raw, info.raw])
      })
    }
    assert.deepEqual(runs[0], runs[1])
  })
}

test('session and timeline bytes use the configured origin regardless of request headers', async () => {
  for (const publicOrigin of [undefined, 'https://showcase.test']) {
    await runServer(createMockServer({latency: 0, publicOrigin}), async base => {
      const expectedOrigin = publicOrigin ?? 'http://127.0.0.1:8787'
      const headerSets = [
        {host: '127.0.0.1:8795'},
        {host: 'localhost:8795', 'x-forwarded-proto': 'https'},
      ]
      const [sessionA, sessionB] = await Promise.all(headerSets.map(headers =>
        getWithHeaders(base + '/xrpc/com.atproto.server.getSession', headers),
      ))
      assert.equal(sessionA.status, 200)
      assert.deepEqual(sessionA, sessionB)
      assert.equal(JSON.parse(sessionA.raw).didDoc.service[0].serviceEndpoint, expectedOrigin)
      const [timelineA, timelineB] = await Promise.all(headerSets.map(headers =>
        getWithHeaders(base + '/xrpc/app.bsky.feed.getTimeline?limit=1', headers),
      ))
      assert.equal(timelineA.status, 200)
      assert.deepEqual(timelineA, timelineB)
      assert.equal(new URL(JSON.parse(timelineA.raw).feed[0].post.author.avatar).origin, expectedOrigin)
    })
  }
})

test('static media, reset, version, and unknown methods are observable', async () => {
  const logs = []
  await runServer(createMockServer({latency: 0, log: line => logs.push(line)}), async base => {
    const {mediaPosts} = buildSeed()
    const {author, record} = mediaPosts[0]
    const path = `/img/feed_thumbnail/plain/${author.did}/${record.embed.images[0].image.ref.$link}@jpeg`
    const image = await fetch(base + path)
    assert.equal(image.headers.get('content-type'), 'image/jpeg')
    const bytes = Buffer.from(await image.arrayBuffer())
    assert.equal(bytes.subarray(0, 2).toString('hex'), 'ffd8')
    const head = await fetch(base + path, {method: 'HEAD'})
    assert.equal(Number(head.headers.get('content-length')), bytes.length)
    assert.equal(await head.text(), '')

    const before = await (await fetch(base + '/__replay/version')).json()
    assert.equal(before.misses, 0)
    assert.equal((await fetch(base + '/reset', {method: 'POST'})).status, 204)
    assert.equal((await fetch(base + '/unknown?ignored=1')).status, 404)
    assert.equal((await fetch(base + '/xrpc/unknown', {method: 'POST'})).status, 404)
    assert.deepEqual(logs, ['MOCK MISS GET /unknown', 'MOCK MISS POST /xrpc/unknown'])
    assert.equal((await (await fetch(base + '/__replay/version')).json()).misses, 2)
    assert.deepEqual(await (await fetch(base + '/__replay/misses')).json(), {
      count: 2,
      items: [
        {seq: 1, method: 'GET', path: '/unknown'},
        {seq: 2, method: 'POST', path: '/xrpc/unknown'},
      ],
    })
    assert.equal((await fetch(base + '/reset', {method: 'POST'})).status, 204)
    assert.equal((await (await fetch(base + '/__replay/version')).json()).misses, 2)
  })
})

test('image paths serve the committed rendition for each preset and format', async () => {
  await runServer(createMockServer({latency: 0}), async base => {
    const {profile, mediaPosts} = buildSeed()
    const {value: studio} = await xrpc(base, 'app.bsky.actor.getProfile', 'GET', undefined, {
      params: {actor: profile.did},
    })
    const {author, record} = mediaPosts[0]
    const blobPath = `/plain/${author.did}/${record.embed.images[0].image.ref.$link}`
    const presets = [
      ['avatar', new URL(studio.avatar).pathname],
      ['avatar_thumbnail', new URL(studio.avatar).pathname.replace('/avatar/', '/avatar_thumbnail/')],
      ['banner', new URL(studio.banner).pathname],
      ['feed_thumbnail', '/img/feed_thumbnail' + blobPath],
      ['feed_fullsize', '/img/feed_fullsize' + blobPath],
    ]
    for (const [preset, path] of presets) {
      const format = preset === 'avatar_thumbnail' ? 'jpeg' : 'webp'
      const requests = [['', format], ['@jpeg', 'jpeg']]
      if (format === 'webp') requests.push(['@webp', 'webp'])
      for (const [suffix, expectedFormat] of requests) {
        const image = await fetch(base + path + suffix)
        assert.equal(image.status, 200)
        assert.equal(image.headers.get('content-type'), `image/${expectedFormat}`)
        assert.deepEqual(Buffer.from(await image.arrayBuffer()),
          readFileSync(new URL(`../images/${preset}.${expectedFormat}`, import.meta.url)))
      }
    }
  })
})

test('validation rejects join misses in the request log and feed', async () => {
  const logs = []
  await runServer(createMockServer({latency: 0, log: line => logs.push(line)}), async base => {
    const path = '/xrpc/app.bsky.actor.searchActorsTypeahead'
    const rejected = await fetch(base + path + '?limit=8')
    assert.equal(rejected.status, 400)
    assert.deepEqual(await rejected.json(), {error: 'InvalidRequest', message: 'Missing q'})
    assert.equal((await fetch(base + '/unknown')).status, 404)
    const badHost = await getWithHeaders(base + '/xrpc/_health', {host: '[::1]:8787'})
    assert.deepEqual(badHost, {status: 400, raw: ''})
    assert.deepEqual(logs, [
      `MOCK REJECT 400 GET ${path} Missing q`,
      'MOCK MISS GET /unknown',
      'MOCK REJECT 400 GET /xrpc/_health Invalid Host header',
    ])
    const {misses, rejects} = await (await fetch(base + '/__replay/version')).json()
    assert.equal(misses, 1)
    assert.equal(rejects, 2)
    assert.deepEqual(await (await fetch(base + '/__replay/misses')).json(), {
      count: 3,
      items: [
        {seq: 1, method: 'GET', path, status: 400, reason: 'Missing q'},
        {seq: 2, method: 'GET', path: '/unknown'},
        {seq: 3, method: 'GET', path: '/xrpc/_health', status: 400, reason: 'Invalid Host header'},
      ],
    })
  })
})

test('the CLI reset listener exposes only POST /reset', async () => {
  const script = fileURLToPath(new URL('../server.js', import.meta.url))
  const child = spawn(process.execPath, [script, '--latency', '0', '--reset-port', '0'], {
    env: {...process.env, MOCK_HOST: '127.0.0.1', PORT: '0'},
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const exited = once(child, 'exit')
  const lines = createInterface({input: child.stdout})
  try {
    let base
    const listening = on(lines, 'line', {close: ['close'], signal: AbortSignal.timeout(5_000)})
    for await (const [line] of listening) {
      const match = /^showcase-mock reset listening on (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)
      if (!match) continue
      base = match[1]
      break
    }
    assert(base, 'the reset listener must start')
    const reset = await fetch(base + '/reset', {method: 'POST', headers: {'x-showcase-reset': '1'}})
    assert.equal(reset.status, 204)
    assert.equal(await reset.text(), '')
    assert.equal((await fetch(base + '/reset')).status, 404)
    assert.equal((await fetch(base + '/__replay/version')).status, 404)
    assert.equal((await fetch(base + '/xrpc/app.bsky.feed.getTimeline', {method: 'POST'})).status, 404)
  } finally {
    lines.close()
    child.kill()
    await exited
  }
})

test('chat calls receive the old public proxy’s empty 404', async () => {
  const logs = []
  const headers = {
    authorization: 'Bearer fixture',
    'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat',
  }
  for (let run = 0; run < 2; run++) {
    await runServer(createMockServer({latency: 0, log: line => logs.push(line)}), async base => {
      const calls = [
        ['GET', 'getLog'],
        ['GET', 'getLog?cursor=0'],
        ['GET', 'getConvoAvailability?members=did%3Aplc%3Afixture'],
        ['POST', 'sendMessage'],
      ]
      for (const [method, endpoint] of calls) {
        const response = await fetch(base + '/xrpc/chat.bsky.convo.' + endpoint, {method, headers})
        assert.equal(response.status, 404)
        assert.equal(response.headers.get('content-type'), null)
        assert.equal(await response.text(), '')
      }
      assert.equal((await (await fetch(base + '/__replay/misses')).json()).count, 0)
    })
  }
  assert.deepEqual(logs, [])
})

for (const volume of [undefined, 400]) {
  test(`mapped routes validate and produce identical bytes at volume ${volume ?? 'default'}`, async () => {
    const seed = buildSeed(volume)
    const {profile, reader, root, replies} = seed
    const options = {volume, latency: 0, publicOrigin: 'https://showcase.test'}
    const runs = []
    for (let run = 0; run < 2; run++) {
      const requestLog = []
      await runServer(createMockServer({...options, log: line => requestLog.push(line)}), async base => {
        const responses = []
        const login = await xrpc(base, 'com.atproto.server.createSession', 'POST', {
          identifier: reader.handle,
          password: 'showcase-local-fixture-2025',
          allowTakendown: true,
        })
        const auth = {authorization: `Bearer ${login.value.accessJwt}`}
        const appview = {...auth, 'atproto-proxy': 'did:web:showcase-replay.invalid#bsky_appview'}
        async function read(nsid, params, headers = appview) {
          const {raw, value} = await xrpc(base, nsid, 'GET', undefined, {params, headers})
          responses.push(raw)
          return value
        }

        const preferences = await read('app.bsky.actor.getPreferences', null, auth)
        assert.deepEqual(preferences.preferences, seed.preferences)
        const labelerParams = new URLSearchParams({detailed: 'true'})
        labelerParams.append('dids', 'did:plc:ar7c4by46qjdydhdevvrndac')
        labelerParams.append('dids', profile.did)
        assert.deepEqual(await read('app.bsky.labeler.getServices', labelerParams), {views: []})
        const ownProfile = await read('app.bsky.actor.getProfile', {actor: reader.did})
        assert.equal(ownProfile.followsCount, 4)
        assert.equal(ownProfile.postsCount, 0)
        const studio = await read('app.bsky.actor.getProfile', {actor: profile.did})
        assert.equal(studio.postsCount, 20)
        assert.equal(studio.followersCount, 1)
        assert.equal(studio.viewer.following, seed.follows[0].uri)
        assert.equal(studio.indexedAt, profile.createdAt)
        assert.equal(new URL(studio.banner).origin, options.publicOrigin)
        assert.deepEqual(await read('app.bsky.unspecced.getConfig'), {})
        assert.deepEqual(await read('app.bsky.graph.getSuggestedFollowsByActor', {actor: profile.did}),
          {suggestions: []})
        assert.deepEqual(await read('com.atproto.identity.resolveHandle', {handle: profile.handle}), {did: profile.did})
        assert.deepEqual(await read('_health', null, {}), {version: 'showcase-mock-v1'})

        const notificationParams = {limit: 40}
        for (let index = 0; index < 3; index++) {
          assert.deepEqual(await read('app.bsky.notification.listNotifications', notificationParams),
            {notifications: []})
        }

        const timeline = 'app.bsky.feed.getTimeline'
        const sizes = []
        const feed = []
        const startCursors = []
        let cursor
        do {
          const page = await read(timeline, cursor ? {limit: 30, cursor} : {limit: 30})
          const first = page.feed[0].post
          assert.equal(page.startCursor, `${Date.parse(first.indexedAt)}__${first.cid}`)
          startCursors.push(page.startCursor)
          sizes.push(page.feed.length)
          feed.push(...page.feed)
          cursor = page.cursor
          assert(sizes.length <= 16, 'Following must end')
        } while (cursor)
        assert.deepEqual(sizes, volume ? [...Array(16).fill(30)] : [30, 30, 20])
        assert.deepEqual(await read(timeline, {since: startCursors[0], limit: 100}), {
          feed: [],
          cursor: startCursors[0],
        })
        const prepend = await read(timeline, {since: startCursors[1], limit: 17})
        assert.deepEqual(prepend.feed, feed.slice(0, 17))
        assert.equal(prepend.startCursor, startCursors[0])
        const exhaustedPrepend = await read(timeline, {
          since: startCursors[1], cursor: prepend.cursor, limit: 17,
        })
        assert.deepEqual(exhaustedPrepend.feed, feed.slice(17, 30))
        assert.equal(exhaustedPrepend.cursor, startCursors[1])
        assert.deepEqual(await read(timeline, {since: startCursors[1], cursor: exhaustedPrepend.cursor}), {
          feed: [],
          cursor: startCursors[1],
        })
        const byRkey = ({post}) => post.uri.split('/').at(-1)
        assert.equal(new Set(feed.map(({post}) => post.uri)).size, 80 + (volume ?? 0))
        assert.equal(byRkey(feed[0]), '3lfiw5nzyq222')
        assert.equal(byRkey(feed.at(-1)), '3lfiw3cp4c222')
        assert.equal(feed[27].post.uri, root.uri)
        assert.equal(feed[27].post.replyCount, 20)
        assert.equal(feed[27].post.likeCount, 0)
        assert.equal(feed[27].post.record.$type, 'app.bsky.feed.post')
        for (let index = 0; index < 3; index++) {
          const peek = await read(timeline, {limit: 1})
          assert.deepEqual(peek.feed, feed.slice(0, 1))
        }

        const threadNsid = 'app.bsky.unspecced.getPostThreadV2'
        const anchor = root.uri.replace(profile.did, profile.handle)
        const threadParams = {anchor, below: 10, branchingFactor: 1, sort: 'oldest'}
        const thread = await read(threadNsid, threadParams)
        assert.equal(thread.hasOtherReplies, false)
        assert.deepEqual(thread.thread.map(item => item.uri), [root, ...replies].map(post => post.uri))
        assert.deepEqual(thread.thread.map(item => item.depth), [0, ...Array(20).fill(1)])
        assert(thread.thread.every(item => item.value.moreParents === false && item.value.moreReplies === 0))
        assert.equal(thread.thread.at(-1).value.post.author.handle, 'quiet-orchard.test')
        const newest = await read(threadNsid, {...threadParams, sort: 'newest', anchor: root.uri})
        assert.equal(newest.thread[1].uri, replies.at(-1).uri)
        const ancestor = await read(threadNsid, {anchor: replies[0].uri})
        assert.deepEqual(ancestor.thread.map(item => [item.uri, item.depth]), [[root.uri, -1], [replies[0].uri, 0]])

        const authorFeed = 'app.bsky.feed.getAuthorFeed'
        const authorParams = {actor: profile.did, filter: 'posts_and_author_threads', includePins: true, limit: 30}
        const posts = await read(authorFeed, authorParams)
        assert.equal(posts.feed.length, 20)
        assert.equal(posts.feed[0].post.uri, root.uri)
        assert(!Object.hasOwn(posts, 'cursor'))
        const unpinned = {...authorParams, includePins: false}
        const replyFeed = await read(authorFeed, {...unpinned, filter: 'posts_with_replies'})
        assert.deepEqual(replyFeed, posts)
        const media = await read(authorFeed, {...unpinned, filter: 'posts_with_media'})
        const videoParams = {...unpinned, filter: 'posts_with_video'}
        const videos = await read(authorFeed, videoParams)
        assert.deepEqual(videos, {feed: []})
        assert.deepEqual(await read(authorFeed, {...videoParams, limit: 1}), videos)
        assert.deepEqual(requestLog, [
          `MOCK GET ${authorFeed} filter=posts_and_author_threads limit=30`,
          `MOCK GET ${authorFeed} filter=posts_with_replies limit=30`,
          `MOCK GET ${authorFeed} filter=posts_with_media limit=30`,
          `MOCK GET ${authorFeed} filter=posts_with_video limit=30`,
          `MOCK GET ${authorFeed} filter=posts_with_video limit=1`,
        ])
        assert.equal(media.feed.length, 12)
        assert(!Object.hasOwn(media, 'cursor'))
        assert.equal(byRkey(media.feed[0]), '3lfiw3n6si222')
        const {thumb, fullsize, alt, aspectRatio} = media.feed[0].post.embed.images[0]
        assert.equal(new URL(thumb).origin, options.publicOrigin)
        assert.equal(new URL(fullsize).origin, options.publicOrigin)
        assert.equal(alt, 'An abstract landscape fixture')
        assert.equal(aspectRatio, undefined)
        const mediaParams = {...authorParams, filter: 'posts_with_media', limit: 6}
        const firstMediaPage = await read(authorFeed, mediaParams)
        const secondMediaPage = await read(authorFeed, {...mediaParams, cursor: firstMediaPage.cursor})
        assert.deepEqual([...firstMediaPage.feed, ...secondMediaPage.feed], media.feed)
        assert(!Object.hasOwn(secondMediaPage, 'cursor'))

        for (let length = 1; length <= 'lumenfern'.length; length++) {
          const q = 'lumenfern'.slice(0, length)
          const {actors} = await read('app.bsky.actor.searchActorsTypeahead', {q, limit: 8})
          assert.deepEqual(actors.map(actor => actor.handle), [profile.handle])
        }
        const actors = await read('app.bsky.actor.searchActors', {q: 'lumenfern', limit: 25})
        assert.deepEqual(actors.actors.map(actor => actor.did), [profile.did])
        assert(!Object.hasOwn(actors, 'cursor'))
        for (const sort of ['top', 'recent']) {
          const search = await read('app.bsky.feed.searchPostsV2', {
            query: 'lumenfern', sort, allTime: true, limit: 25,
          }, {'x-bsky-search-v2-override': 'showcase-local-search'})
          assert.equal(search.posts.length, 20)
          assert(!Object.hasOwn(search, 'cursor'))
          assert(search.posts.every(post => post.author.did === profile.did && !Object.hasOwn(post.author, 'viewer')))
          assert.equal(search.posts.filter(post => post.embed).length, 12)
          const single = search.posts.find(post => post.uri !== root.uri)
          const singleThread = await read(threadNsid, {...threadParams, anchor: single.uri})
          assert.deepEqual(singleThread.thread.map(item => [item.uri, item.depth]), [[single.uri, 0]])
        }

        const paths = [
          studio.avatar,
          studio.avatar.replace('/img/avatar/', '/img/avatar_thumbnail/'),
          studio.banner,
          thumb,
          fullsize,
        ]
        for (const url of paths) {
          const image = await fetch(base + new URL(url).pathname)
          assert.equal(image.status, 200)
          assert.match(image.headers.get('content-type'), /^image\/(webp|jpeg)$/)
          assert.equal(image.headers.get('date'), null)
          responses.push(Buffer.from(await image.arrayBuffer()))
        }
        assert.equal((await (await fetch(base + '/__replay/misses')).json()).count, 0)
        runs.push(responses)
      })
    }
    assert.deepEqual(runs[0], runs[1])
  })

  test(`write stubs validate and leave the seed unchanged at volume ${volume ?? 'default'}`, async () => {
    const {reader, profile, root} = buildSeed(volume)
    await runServer(createMockServer({volume, latency: 0}), async base => {
      const timeline = 'app.bsky.feed.getTimeline'
      const before = await xrpc(base, timeline)
      const like = {
        repo: reader.did,
        collection: 'app.bsky.feed.like',
        record: {subject: {uri: root.uri, cid: root.cid}, createdAt: root.record.createdAt},
      }
      const create = 'com.atproto.repo.createRecord'
      const created = await xrpc(base, create, 'POST', like)
      assert(created.value.uri.startsWith(`at://${reader.did}/app.bsky.feed.like/`))
      assert.equal((await xrpc(base, create, 'POST', like)).raw, created.raw)
      for (const collection of ['app.bsky.feed.repost', 'app.bsky.graph.follow']) {
        await xrpc(base, create, 'POST', {...like, collection})
      }
      const rkey = created.value.uri.split('/').at(-1)
      const updated = await xrpc(base, 'com.atproto.repo.putRecord', 'POST', {...like, rkey})
      assert.equal(updated.value.uri, created.value.uri)
      await xrpc(base, 'com.atproto.repo.deleteRecord', 'POST', {repo: like.repo, collection: like.collection, rkey})
      await xrpc(base, 'com.atproto.repo.applyWrites', 'POST', {repo: reader.did, writes: []})
      const procedures = [
        ['app.bsky.actor.putPreferences', {preferences: []}],
        ['app.bsky.notification.updateSeen', {seenAt: root.record.createdAt}],
        ['app.bsky.bookmark.createBookmark', {uri: root.uri, cid: root.cid}],
        ['app.bsky.bookmark.deleteBookmark', {uri: root.uri}],
        ['app.bsky.graph.muteActor', {actor: profile.did}],
        ['app.bsky.graph.unmuteActor', {actor: profile.did}],
        ['app.bsky.graph.muteThread', {root: root.uri}],
        ['app.bsky.graph.unmuteThread', {root: root.uri}],
      ]
      for (const [nsid, body] of procedures) {
        await xrpc(base, nsid, 'POST', body)
      }
      assert.equal((await xrpc(base, timeline)).raw, before.raw)
    })
  })
}

test('a like returns a stable TID the client can use to unlike', async () => {
  const {reader, root} = buildSeed()
  const collection = 'app.bsky.feed.like'
  const created = []
  for (const createdAt of [root.record.createdAt, '2026-01-01T00:00:00.000Z']) {
    await runServer(createMockServer({latency: 0}), async base => {
      const readPostViews = async () => {
        const {value: thread} = await xrpc(base, 'app.bsky.unspecced.getPostThreadV2', 'GET', undefined, {
          params: {anchor: root.uri},
        })
        const {value: timeline} = await xrpc(base, 'app.bsky.feed.getTimeline')
        return [
          thread.thread.find(item => item.depth === 0).value.post,
          timeline.feed.find(item => item.post.uri === root.uri).post,
        ]
      }
      const before = await readPostViews()
      for (const post of before) {
        assert.equal(post.viewer.like, undefined)
        assert.equal(post.likeCount, 0)
      }

      const result = await xrpc(base, 'com.atproto.repo.createRecord', 'POST', {
        repo: reader.did,
        collection,
        record: {$type: collection, subject: {uri: root.uri, cid: root.cid}, createdAt},
      })
      const prefix = `at://${reader.did}/${collection}/`
      assert(result.value.uri.startsWith(prefix))
      const rkey = result.value.uri.slice(prefix.length)
      assert.match(rkey, /^[2-7a-j][2-7a-z]{12}$/, 'the SDK requires a TID to delete the like')
      assert.match(result.value.cid, /^bafyrei[a-z2-7]{52}$/)
      created.push(result.raw)
      assert.deepEqual(await readPostViews(), before)

      const deleted = await xrpc(base, 'com.atproto.repo.deleteRecord', 'POST', {
        repo: reader.did,
        collection,
        rkey,
      })
      assert.deepEqual(deleted.value, {})
      assert.deepEqual(await readPostViews(), before)
      assert.equal((await (await fetch(base + '/__replay/misses')).json()).count, 0)
    })
  }
  assert.equal(created[0], created[1])
})

test('a missing thread anchor returns the lexicon not-found item', async () => {
  await runServer(createMockServer({latency: 0}), async base => {
    const {profile} = buildSeed()
    const anchor = `at://${profile.did}/app.bsky.feed.post/absent`
    const {value} = await xrpc(base, 'app.bsky.unspecced.getPostThreadV2', 'GET', undefined, {
      params: {anchor},
    })
    assert.deepEqual(value, {
      thread: [{uri: anchor, depth: 0, value: {$type: 'app.bsky.unspecced.defs#threadItemNotFound'}}],
      hasOtherReplies: false,
    })
  })
})

test('XRPC HEAD preserves GET status and headers without a body', async () => {
  await runServer(createMockServer({latency: 0}), async base => {
    const url = base + '/xrpc/app.bsky.feed.getTimeline?limit=1'
    const response = await fetch(url)
    assert.equal(response.status, 200)
    const bytes = await response.arrayBuffer()
    assert(bytes.byteLength > 0)

    const head = await fetch(url, {method: 'HEAD'})
    assert.equal(head.status, response.status)
    assert.equal(head.headers.get('content-type'), response.headers.get('content-type'))
    assert.equal(Number(head.headers.get('content-length')), bytes.byteLength)
    assert.equal(head.headers.get('date'), null)
    assert.equal(await head.text(), '')
  })
})

test('the mock uses fixed default delays and can disable them', async () => {
  await runServer(createMockServer(), async base => {
    const {latencyMs} = await (await fetch(base + '/__replay/version')).json()
    assert.deepEqual(latencyMs, {xrpc: 60, image: 30})
    const start = performance.now()
    const {value: profile} = await xrpc(base, 'app.bsky.actor.getProfile', 'GET', undefined, {
      params: {actor: 'lumenfern-studio.test'},
    })
    assert(performance.now() - start >= 55)
    const imageStart = performance.now()
    assert.equal((await fetch(base + new URL(profile.avatar).pathname)).status, 200)
    assert(performance.now() - imageStart >= 25)
  })
  await runServer(createMockServer({latency: 0}), async base => {
    const {latencyMs} = await (await fetch(base + '/__replay/version')).json()
    assert.deepEqual(latencyMs, {xrpc: 0, image: 0})
  })
})

test('logQuery adds the query string to miss and reject log lines only', async () => {
  const logs = []
  await runServer(createMockServer({latency: 0, log: line => logs.push(line), logQuery: true}), async base => {
    const typeahead = '/xrpc/app.bsky.actor.searchActorsTypeahead'
    assert.equal((await fetch(base + '/xrpc/com.example.unknownRoute?repo=a&rkey=c')).status, 404)
    assert.equal((await fetch(base + typeahead + '?limit=8')).status, 400)
    assert.deepEqual(logs, [
      'MOCK MISS GET /xrpc/com.example.unknownRoute?repo=a&rkey=c',
      `MOCK REJECT 400 GET ${typeahead}?limit=8 Missing q`,
    ])
    assert.deepEqual(await (await fetch(base + '/__replay/misses')).json(), {
      count: 2,
      items: [
        {seq: 1, method: 'GET', path: '/xrpc/com.example.unknownRoute'},
        {seq: 2, method: 'GET', path: typeahead, status: 400, reason: 'Missing q'},
      ],
    })
  })
})

test('age assurance config and record reads get the old Caddy empty 404, uncounted', async () => {
  await runServer(createMockServer({latency: 0, log: () => {}}), async base => {
    for (const path of [
      '/xrpc/app.bsky.ageassurance.getConfig',
      '/xrpc/com.atproto.repo.getRecord?repo=did%3Aplc%3Ax&collection=chat.bsky.actor.declaration&rkey=self',
    ]) {
      const response = await fetch(base + path)
      assert.equal(response.status, 404)
      assert.equal(await response.text(), '')
    }
    const {misses, rejects} = await (await fetch(base + '/__replay/version')).json()
    assert.equal(misses + rejects, 0)
  })
})

test('the moderation authority handle resolves to its old VM DID', async () => {
  await runServer(createMockServer({latency: 0, log: () => {}}), async base => {
    const response = await fetch(base + '/xrpc/com.atproto.identity.resolveHandle?handle=mod-authority.test')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {did: 'did:plc:wlk63kq5y7pwhpxm562ghfrf'})
  })
})

test('getProfiles returns the same detailed profile as getProfile', async () => {
  await runServer(createMockServer({latency: 0, log: () => {}}), async base => {
    const did = 'did:plc:3yai3rotz53sb23ajmex466k'
    const one = await (await fetch(base + '/xrpc/app.bsky.actor.getProfile?actor=' + encodeURIComponent(did))).json()
    const many = await fetch(base + '/xrpc/app.bsky.actor.getProfiles?actors=' + encodeURIComponent(did))
    assert.equal(many.status, 200)
    assert.deepEqual(await many.json(), {profiles: [one]})
    assert.equal((await fetch(base + '/xrpc/app.bsky.actor.getProfiles')).status, 400)
  })
})
