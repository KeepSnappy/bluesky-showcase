import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

import {avatar, buildSeed, landscape, mockCid, POST_COLLECTION} from './seed.js'

// Routes the old VM's public Caddy answered with an empty 404 (checked against
// showcase.keepsnappy.com on 12-01): the app fails open on a missing age
// assurance config and treats a missing record as absent.
const CADDY_NOT_FOUND = new Set(['app.bsky.ageassurance.getConfig', 'com.atproto.repo.getRecord'])
// Handles the app resolves that aren't fixture authors: the build's moderation
// authority, with the DID the old VM's PLC returned.
const EXTRA_HANDLES = new Map([['mod-authority.test', 'did:plc:wlk63kq5y7pwhpxm562ghfrf']])

const DEFAULT_ORIGIN = 'http://127.0.0.1:8787'
const PROXY_DID = 'did:web:showcase-replay.invalid'
const VERSION = 'showcase-mock-v1'
const HOST_PATTERN = /^[A-Za-z0-9.-]+(:[0-9]{1,5})?$/
const MAX_BODY_BYTES = 1024 * 1024
const MAX_RECENT_FAILURES = 1_000

function send(res, status, headers = {}, bytes = Buffer.alloc(0)) {
  const lengths = status === 204 ? {} : {'content-length': bytes.length}
  res.writeHead(status, {...headers, ...lengths})
  res.end(bytes)
}

function json(res, status, value) {
  send(res, status, {'content-type': 'application/json'}, Buffer.from(JSON.stringify(value)))
}

class XrpcError extends Error {
  constructor(status, error, message) {
    super(message)
    this.status = status
    this.error = error
  }
}

function invalid(message) {
  return new XrpcError(400, 'InvalidRequest', message)
}

function required(params, key) {
  const value = params.get(key)
  if (!value) throw invalid(`Missing ${key}`)
  return value
}

function integerParam(params, name, fallback, min, max) {
  const value = params.get(name)
  if (value === null) return fallback
  const parsed = Number(value)
  if (!/^\d+$/.test(value) || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw invalid(`Invalid ${name}`)
  }
  return parsed
}

function page(items, field, params, defaultLimit, listKey, map) {
  const limit = integerParam(params, 'limit', defaultLimit, 1, 100)
  const prefix = mockCid(listKey).slice(-12) + '.'
  const cursor = params.get('cursor')
  let start = 0
  if (cursor !== null) {
    if (!cursor.startsWith(prefix) || !/^\d+$/.test(cursor.slice(prefix.length))) {
      throw invalid('Invalid cursor')
    }
    start = Number(cursor.slice(prefix.length))
    if (!Number.isSafeInteger(start) || start < 1 || start >= items.length) {
      throw invalid('Invalid cursor')
    }
  }
  const end = start + limit
  return {
    [field]: items.slice(start, end).map(map),
    ...(end < items.length && {cursor: prefix + end}),
  }
}

function timelineBound(cursor, name) {
  if (!cursor) return
  const match = /^(-?\d+)__(.+)$/.exec(cursor)
  if (!match || match[2].includes('__') || !Number.isFinite(new Date(Number(match[1])).getTime())) {
    throw invalid(`Invalid ${name} cursor`)
  }
  return {time: Number(match[1]), cid: match[2]}
}

function compareTimelineKeys(left, right) {
  return left.time - right.time || (left.cid > right.cid ? 1 : left.cid < right.cid ? -1 : 0)
}

function packTimelineKey({time, cid}) {
  return `${time}__${cid}`
}

function syntheticToken(did, refresh) {
  const typ = refresh ? 'refresh+jwt' : 'at+jwt'
  const scope = refresh ? 'com.atproto.refresh' : 'com.atproto.access'
  const payload = {
    scope,
    sub: did,
    aud: PROXY_DID,
    ...(refresh && {jti: 'showcase-replay-refresh'}),
    iat: 1735689600,
    exp: 4102444800,
  }
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  // Reuse the replay JWT shape. The signature segment is a fixture marker.
  const signature = Buffer.from('showcase-replay-not-signed').toString('base64url')
  return `${encode({alg: 'HS256', typ})}.${encode(payload)}.${signature}`
}

function sessionInfo({did, handle}, origin, tokens) {
  return {
    did,
    handle,
    email: `${handle.split('.')[0]}@example.invalid`,
    emailConfirmed: true,
    active: true,
    didDoc: {
      id: did,
      alsoKnownAs: [`at://${handle}`],
      service: [{
        id: '#atproto_pds',
        type: 'AtprotoPersonalDataServer',
        serviceEndpoint: origin,
      }],
    },
    ...(tokens && {
      accessJwt: syntheticToken(did, false),
      refreshJwt: syntheticToken(did, true),
    }),
  }
}

function imagePath(preset, did, {cid}) {
  return `/img/${preset}/plain/${did}/${cid}`
}

function imageFiles({users, mediaPosts}) {
  const files = new Map()
  function addPreset(preset, source, dids) {
    const formats = preset === 'avatar_thumbnail' ? ['jpeg'] : ['webp', 'jpeg']
    const variants = formats.map(format => [format, {
      mimeType: `image/${format}`,
      bytes: readFileSync(new URL(`./images/${preset}.${format}`, import.meta.url)),
    }])
    for (const did of dids) {
      const path = imagePath(preset, did, source)
      files.set(path, variants[0][1])
      for (const [format, image] of variants) files.set(`${path}@${format}`, image)
    }
  }

  const userDids = users.map(user => user.did)
  const mediaDids = new Set(mediaPosts.map(post => post.author.did))
  addPreset('avatar', avatar, userDids)
  addPreset('avatar_thumbnail', avatar, userDids)
  addPreset('banner', landscape, userDids)
  addPreset('feed_thumbnail', landscape, mediaDids)
  addPreset('feed_fullsize', landscape, mediaDids)
  return files
}

function newestFirst(left, right) {
  return left.rkey < right.rkey ? 1 : left.rkey > right.rkey ? -1 : 0
}

const AUTHOR_FEED = 'app.bsky.feed.getAuthorFeed'
const LIKE_COLLECTION = 'app.bsky.feed.like'
const DEFAULT_AUTHOR_FILTER = 'posts_with_replies'
const DEFAULT_AUTHOR_LIMIT = 50

function queryRoutes(seed) {
  const {users, reader, follows, posts, root, replies, preferences} = seed
  const usersById = new Map(users.flatMap(user => [[user.handle, user], [user.did, user]]))
  const postsByUri = new Map(posts.map(post => [post.uri, post]))
  const postsByActor = new Map(users.map(user => [user.did, []]))
  const followedByReader = new Map(follows.map(follow => [follow.subject, follow.uri]))
  const sortedPosts = [...posts].sort(newestFirst)
  for (const post of sortedPosts) postsByActor.get(post.author.did).push(post)
  const following = sortedPosts
    .filter(post => followedByReader.has(post.author.did))
    .map(post => ({post, time: Date.parse(post.record.createdAt), cid: post.cid}))
    .sort((left, right) => compareTimelineKeys(right, left))

  function userById(id, status = 400) {
    const user = usersById.get(id)
    if (!user) throw new XrpcError(status, 'ActorNotFound', 'Unknown Showcase actor')
    return user
  }

  function basicProfile({did, handle, displayName}, origin, viewer = true) {
    const followingUri = followedByReader.get(did)
    return {
      did,
      handle,
      displayName,
      avatar: origin + imagePath('avatar', did, avatar),
      ...(viewer && {viewer: followingUri ? {following: followingUri} : {}}),
    }
  }

  function detailedProfile(user, origin) {
    return {
      ...basicProfile(user, origin),
      description: user.description,
      banner: origin + imagePath('banner', user.did, landscape),
      followersCount: Number(followedByReader.has(user.did)),
      followsCount: user === reader ? follows.length : 0,
      postsCount: postsByActor.get(user.did).length,
      createdAt: user.createdAt,
      indexedAt: user.createdAt,
    }
  }

  function postView({uri, cid, author, record}, origin, viewer = true) {
    const view = {
      uri,
      cid,
      author: basicProfile(author, origin, viewer),
      record,
      indexedAt: record.createdAt,
      likeCount: 0,
      repostCount: 0,
      replyCount: uri === root.uri ? replies.length : 0,
      quoteCount: 0,
      bookmarkCount: 0,
      ...(viewer && {viewer: {}}),
    }
    if (record.embed) {
      view.embed = {
        $type: 'app.bsky.embed.images#view',
        images: record.embed.images.map(({alt}) => ({
          thumb: origin + imagePath('feed_thumbnail', author.did, landscape),
          fullsize: origin + imagePath('feed_fullsize', author.did, landscape),
          alt,
        })),
      }
    }
    return view
  }

  function feedView(post, origin) {
    return {post: postView(post, origin)}
  }

  function threadItem(post, depth, origin, moreReplies = 0) {
    return {
      uri: post.uri,
      depth,
      value: {
        $type: 'app.bsky.unspecced.defs#threadItemPost',
        post: postView(post, origin),
        moreParents: false,
        moreReplies,
        opThread: !post.record.reply,
        hiddenByThreadgate: false,
        mutedByViewer: false,
      },
    }
  }

  function postThread(params, origin) {
    const anchorUri = required(params, 'anchor')
    const match = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(anchorUri)
    if (!match) throw invalid('Invalid thread anchor')
    const [, actor, key] = match
    const author = usersById.get(actor)
    const anchor = author && postsByUri.get(`at://${author.did}/${POST_COLLECTION}/${key}`)
    if (!anchor) {
      return {
        thread: [{uri: anchorUri, depth: 0, value: {$type: 'app.bsky.unspecced.defs#threadItemNotFound'}}],
        hasOtherReplies: false,
      }
    }

    const includeParent = anchor.record.reply && params.get('above') !== 'false'
    const below = integerParam(params, 'below', 6, 0, 20)
    const isRoot = anchor.uri === root.uri
    const children = isRoot && below > 0
      ? params.get('sort') === 'newest' ? [...replies].reverse() : replies
      : []
    const thread = []
    if (includeParent) thread.push(threadItem(root, -1, origin, replies.length - 1))
    thread.push(threadItem(anchor, 0, origin, isRoot ? replies.length - children.length : 0))
    for (const child of children) thread.push(threadItem(child, 1, origin))
    return {thread, hasOtherReplies: false}
  }

  function matchingActors(query) {
    return users.filter(user =>
      user.handle.startsWith(query) || user.displayName.toLowerCase().startsWith(query),
    )
  }

  return new Map([
    ['com.atproto.server.getSession', (_params, origin) => sessionInfo(reader, origin, false)],
    ['app.bsky.actor.getPreferences', () => ({preferences})],
    ['app.bsky.labeler.getServices', () => ({views: []})],
    ['app.bsky.actor.getProfile', (params, origin) => detailedProfile(userById(required(params, 'actor')), origin)],
    // The app reads the reader's own profile this way after a like.
    ['app.bsky.actor.getProfiles', (params, origin) => {
      const actors = params.getAll('actors')
      if (actors.length === 0) throw invalid('Missing actors')
      return {profiles: actors.map(actor => detailedProfile(userById(actor), origin))}
    }],
    ['app.bsky.notification.listNotifications', () => ({notifications: []})],
    ['app.bsky.unspecced.getConfig', () => ({})],
    ['app.bsky.feed.getTimeline', (params, origin) => {
      const limit = integerParam(params, 'limit', 50, 1, 100)
      const since = params.get('since')
      const lower = timelineBound(since, 'since')
      const upper = timelineBound(params.get('cursor'), 'pagination')
      const items = following.filter(item =>
        (!lower || compareTimelineKeys(item, lower) > 0) &&
        (!upper || compareTimelineKeys(item, upper) < 0),
      ).slice(0, limit + 1)
      const feed = items.slice(0, limit).map(({post}) => feedView(post, origin))
      const cursor = items.length > limit ? packTimelineKey(items[limit - 1]) : since || undefined
      return {
        feed,
        ...(cursor && {cursor}),
        ...(feed.length > 0 && {startCursor: packTimelineKey(items[0])}),
      }
    }],
    ['app.bsky.unspecced.getPostThreadV2', postThread],
    [AUTHOR_FEED, (params, origin) => {
      const {did} = userById(required(params, 'actor'))
      const filter = params.get('filter') ?? DEFAULT_AUTHOR_FILTER
      const posts = postsByActor.get(did)
      const items = {
        posts_with_replies: () => posts,
        posts_no_replies: () => posts.filter(post => !post.record.reply),
        posts_and_author_threads: () => posts.filter(post => !post.record.reply),
        posts_with_media: () => posts.filter(post => post.record.embed),
        // The Showcase seed has image embeds only.
        posts_with_video: () => [],
      }
      if (!Object.hasOwn(items, filter)) throw invalid('Invalid author feed filter')
      return page(items[filter](), 'feed', params, DEFAULT_AUTHOR_LIMIT, `${did}/${filter}`, post => feedView(post, origin))
    }],
    ['app.bsky.graph.getSuggestedFollowsByActor', () => ({suggestions: []})],
    ['app.bsky.actor.searchActorsTypeahead', (params, origin) => {
      const query = required(params, 'q').trim().toLowerCase().replace(/\.$/, '')
      const limit = integerParam(params, 'limit', 10, 1, 100)
      return {actors: matchingActors(query).slice(0, limit).map(user => basicProfile(user, origin))}
    }],
    ['app.bsky.actor.searchActors', (params, origin) => {
      const query = required(params, 'q').trim().toLowerCase()
      const items = matchingActors(query)
      return page(items, 'actors', params, 25, `actors/${query}`, user => ({
        ...basicProfile(user, origin),
        description: user.description,
        indexedAt: user.createdAt,
      }))
    }],
    ['app.bsky.feed.searchPostsV2', (params, origin) => {
      const query = required(params, 'query').trim().toLowerCase()
      const sort = params.get('sort') ?? 'top'
      const items = sortedPosts.filter(post => post.record.text.toLowerCase().includes(query))
      return page(items, 'posts', params, 25, `search/${query}/${sort}`, post => postView(post, origin, false))
    }],
    ['com.atproto.identity.resolveHandle', params => {
      const handle = required(params, 'handle').toLowerCase()
      return {did: EXTRA_HANDLES.get(handle) ?? userById(handle).did}
    }],
    ['_health', () => ({version: VERSION})],
  ])
}

async function readJsonBody(req) {
  const chunks = []
  let length = 0
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) {
      req.resume()
      throw new XrpcError(413, 'PayloadTooLarge', 'Request body exceeds 1 MiB')
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks, length))
  } catch {
    throw invalid('Invalid JSON body')
  }
}

async function recordResult(req, requireKey = false) {
  const {repo, collection, rkey, record} = (await readJsonBody(req)) ?? {}
  if (typeof repo !== 'string' || !/^[a-zA-Z0-9.:%-]+$/.test(repo) ||
      typeof collection !== 'string' || !/^[a-zA-Z0-9.-]+$/.test(collection) ||
      (requireKey && !rkey) ||
      (rkey !== undefined && (typeof rkey !== 'string' || !/^[a-zA-Z0-9._~:-]+$/.test(rkey)))) {
    throw invalid('Expected a repo, collection, and valid record key')
  }
  let key = rkey
  if (key === undefined) {
    const subjectUri = record?.subject?.uri
    if (collection === LIKE_COLLECTION && typeof subjectUri === 'string') {
      // The SDK validates the like key as a TID before sending deleteRecord.
      // Hash the subject identity so the client's createdAt cannot change it.
      key = `2${mockCid(JSON.stringify([repo, subjectUri])).slice(-12)}`
    } else {
      key = `mock-${mockCid(JSON.stringify({repo, collection, record})).slice(-20)}`
    }
  }
  const uri = `at://${repo}/${collection}/${key}`
  return {uri, cid: mockCid(uri)}
}

function procedureRoutes({reader}) {
  return new Map([
    ['com.atproto.server.createSession', (_req, origin) => sessionInfo(reader, origin, true)],
    ['com.atproto.server.refreshSession', (_req, origin) => sessionInfo(reader, origin, true)],
    ['com.atproto.server.deleteSession', () => undefined],
    ['com.atproto.repo.createRecord', req => recordResult(req)],
    ['com.atproto.repo.putRecord', req => recordResult(req, true)],
    ['com.atproto.repo.deleteRecord', () => ({})],
    ['com.atproto.repo.applyWrites', () => ({})],
    ['app.bsky.actor.putPreferences', () => undefined],
    ['app.bsky.notification.updateSeen', () => undefined],
    ['app.bsky.bookmark.createBookmark', () => undefined],
    ['app.bsky.bookmark.deleteBookmark', () => undefined],
    ['app.bsky.graph.muteActor', () => undefined],
    ['app.bsky.graph.unmuteActor', () => undefined],
    ['app.bsky.graph.muteThread', () => undefined],
    ['app.bsky.graph.unmuteThread', () => undefined],
  ])
}

export function createMockServer({volume = 0, latency, publicOrigin = DEFAULT_ORIGIN, log = console.error, logQuery = false} = {}) {
  if (latency !== undefined && (!Number.isInteger(latency) || latency < 0 || latency > 2_147_483_647)) {
    throw new RangeError('Latency must be a nonnegative whole number of milliseconds')
  }
  const seed = buildSeed(volume)
  const images = imageFiles(seed)
  const queries = queryRoutes(seed)
  const procedures = procedureRoutes(seed)
  const latencyMs = {xrpc: latency ?? 60, image: latency ?? 30}
  let misses = 0
  let rejects = 0
  const recentFailures = []

  // logQuery adds the query string to the log line only (the device miss loop
  // needs the params); the miss list keeps the bare path.
  function recordFailure(method, path, status, reason, search = '') {
    const shown = logQuery && search ? path + search : path
    if (status === undefined) {
      misses++
      log(`MOCK MISS ${method} ${shown}`)
    } else {
      rejects++
      log(`MOCK REJECT ${status} ${method} ${shown} ${reason}`)
    }
    recentFailures.push({seq: misses + rejects, method, path, ...(status !== undefined && {status, reason})})
    if (recentFailures.length > MAX_RECENT_FAILURES) recentFailures.shift()
  }

  async function handle(req, res, target) {
    const {method, headers} = req
    if (!target || target.origin !== DEFAULT_ORIGIN || !req.url.startsWith('/') || req.url.startsWith('//')) {
      req.resume()
      recordFailure(method, req.url.split('?', 1)[0], 400, 'Invalid request target')
      return send(res, 400)
    }
    const {pathname: path, searchParams} = target
    if (headers.host !== undefined && !HOST_PATTERN.test(headers.host)) {
      req.resume()
      recordFailure(method, path, 400, 'Invalid Host header', target.search)
      return send(res, 400)
    }
    const read = method === 'GET' || method === 'HEAD'
    if (read && path === '/__replay/version') {
      return json(res, 200, {version: VERSION, volume, posts: seed.posts.length, latencyMs, misses, rejects})
    }
    if (read && path === '/__replay/misses') {
      return json(res, 200, {count: misses + rejects, items: recentFailures})
    }
    if (method === 'POST' && path === '/reset') {
      req.resume()
      return send(res, 204)
    }
    const image = read && images.get(path)
    if (image) {
      if (latencyMs.image) await delay(latencyMs.image)
      return send(res, 200, {'content-type': image.mimeType}, image.bytes)
    }
    if (path.startsWith('/xrpc/')) {
      const nsid = path.slice('/xrpc/'.length)
      // The old public Caddy allowlist returned an empty 404 before chat, age
      // assurance config, or record reads reached the PDS or AppView.
      if (nsid.startsWith('chat.bsky.') || CADDY_NOT_FOUND.has(nsid)) {
        req.resume()
        return send(res, 404)
      }
      const query = read && queries.get(nsid)
      const procedure = method === 'POST' && procedures.get(nsid)
      if (query || procedure) {
        if (latencyMs.xrpc) await delay(latencyMs.xrpc)
        const value = query ? query(searchParams, publicOrigin) : await procedure(req, publicOrigin)
        req.resume()
        if (value === undefined) return send(res, 200)
        if (method === 'GET' && nsid === AUTHOR_FEED) {
          const filter = searchParams.get('filter') ?? DEFAULT_AUTHOR_FILTER
          const limit = Number(searchParams.get('limit') ?? DEFAULT_AUTHOR_LIMIT)
          log(`MOCK GET ${AUTHOR_FEED} filter=${filter} limit=${limit}`)
        }
        return json(res, 200, value)
      }
    }

    req.resume()
    recordFailure(method, path, undefined, undefined, target.search)
    json(res, 404, {error: 'MethodNotImplemented', message: 'Unknown Showcase mock route'})
  }

  return createServer((req, res) => {
    res.sendDate = false
    const target = URL.parse(req.url, DEFAULT_ORIGIN)
    handle(req, res, target).catch(error => {
      if (res.headersSent) return res.destroy()
      if (error instanceof XrpcError) {
        req.resume()
        recordFailure(req.method, target.pathname, error.status, error.message, target.search)
        return json(res, error.status, {error: error.error, message: error.message})
      }
      log(`MOCK ERROR ${req.method}: request handler failed`)
      send(res, 500)
    })
  })
}

function main() {
  const {values} = parseArgs({options: {
    volume: {type: 'string'},
    latency: {type: 'string'},
    'reset-port': {type: 'string'},
  }})
  const host = process.env.MOCK_HOST ?? '127.0.0.1'
  const port = Number(process.env.PORT ?? 8787)
  const resetPort = values['reset-port']
  if (resetPort !== undefined && (!/^\d+$/.test(resetPort) || Number(resetPort) > 65535)) {
    throw new RangeError('Reset port must be a whole number from 0 to 65535')
  }
  const server = createMockServer({
    volume: values.volume === undefined ? undefined : Number(values.volume),
    latency: values.latency === undefined ? undefined : Number(values.latency),
    publicOrigin: process.env.MOCK_PUBLIC_ORIGIN,
    logQuery: process.env.MOCK_LOG_QUERY === '1',
  })
  server.listen(port, host, () => {
    console.log(`showcase-mock listening on http://${host}:${server.address().port}`)
  })
  const resetServer = resetPort === undefined ? undefined : createServer((req, res) => {
    res.sendDate = false
    req.resume()
    send(res, req.method === 'POST' && req.url === '/reset' ? 204 : 404)
  })
  resetServer?.listen(Number(resetPort), '127.0.0.1', () => {
    console.log(`showcase-mock reset listening on http://127.0.0.1:${resetServer.address().port}`)
  })
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close()
      resetServer?.close()
    })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
