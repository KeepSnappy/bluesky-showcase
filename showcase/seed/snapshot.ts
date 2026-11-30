import assert from 'node:assert/strict'

import type {TestNetwork} from '../../dev-env/showcase-deps.ts'
import {SEARCH_QUERY, THREAD_ROOT_RANK, type seed} from './seed.ts'

export const SEARCH_V2_FIXTURE_HEADER = 'showcase-local-search'

type Fixtures = Awaited<ReturnType<typeof seed>>

export async function capture(network: TestNetwork, fixtures: Fixtures, publicOrigin?: string) {
  const {reader, root, profile} = fixtures
  const {agent} = reader
  agent.setHeader('atproto-proxy', `${network.bsky.serverDid}#bsky_appview`)
  // Page Following to its end, as the journey does to reach its oldest post.
  // The last page has no cursor; that is where the app stops paging.
  const timeline: Awaited<ReturnType<typeof agent.getTimeline>>['data'][] = []
  let cursor: string | undefined
  do {
    const {data} = await agent.getTimeline({limit: 30, cursor})
    timeline.push(data)
    cursor = data.cursor
    assert(timeline.length <= 5, 'Following does not end')
  } while (cursor)
  const [first] = timeline
  assert.deepEqual(timeline.map(page => page.feed.length), [30, 30, 20], 'Following page sizes differ')
  assert.equal(first.feed[THREAD_ROOT_RANK - 1]?.post.uri, root.uri, 'Thread root moved in Following')
  const following = timeline.flatMap(page => page.feed)
  assert.equal(new Set(following.map(({post}) => post.uri)).size, 80, 'Following repeats posts across pages')
  const createdAt = following.map(({post}) => (post.record as {createdAt: string}).createdAt)
  assert.deepEqual(createdAt, [...createdAt].sort().reverse(), 'Following is not newest first across pages')

  const {data: thread} = await agent.getPostThread({uri: root.uri, depth: 1})
  assert('replies' in thread.thread && Array.isArray(thread.thread.replies))
  assert.equal(thread.thread.replies.length, 20)
  const {data: threadV2} = await agent.app.bsky.unspecced.getPostThreadV2({
    anchor: root.uri,
    below: 1,
    sort: 'oldest',
  })
  assert.equal(threadV2.thread.filter(item => item.depth === 1).length, 20)

  const {data: profileView} = await agent.getProfile({actor: profile.did})
  assert(profileView.avatar && profileView.banner, 'Missing profile images')
  assert.equal(profileView.createdAt, profile.createdAt, 'Profile creation date differs from the seed')
  assert.equal(profileView.indexedAt, profile.createdAt, 'Profile index date differs from the seed')
  const {data: posts} = await agent.getAuthorFeed({
    actor: profile.did,
    filter: 'posts_no_replies',
    limit: 30,
  })
  assert.equal(posts.feed.length, 20)
  // One page each: the app asks for a next page only when there is a cursor.
  assert.equal(posts.cursor, undefined, 'Profile Posts has a next page; snapshot it too')
  const {data: media} = await agent.getAuthorFeed({
    actor: profile.did,
    filter: 'posts_with_media',
    limit: 30,
  })
  assert.equal(media.feed.length, 12)
  assert.equal(media.cursor, undefined, 'Profile Media has a next page; snapshot it too')

  const {data: searchPosts} = await agent.app.bsky.feed.searchPosts({
    q: SEARCH_QUERY,
    sort: 'latest',
    limit: 25,
  })
  assert.equal(searchPosts.posts.length, 20)
  const {data: searchActors} = await agent.app.bsky.actor.searchActors({
    q: SEARCH_QUERY,
    limit: 25,
  })
  assert.deepEqual(searchActors.actors.map(actor => actor.did), [profile.did])
  const searchV2Endpoint = 'app.bsky.feed.searchPostsV2'
  const searchV2Params = {query: SEARCH_QUERY, sort: 'recent' as const, allTime: true, limit: 25}
  const {data: searchPostsV2} = publicOrigin
    ? await agent.app.bsky.feed.searchPostsV2(searchV2Params)
    : await network.bsky.getAgent().app.bsky.feed.searchPostsV2(searchV2Params, {
        headers: {
          ...await network.serviceHeaders(reader.did, searchV2Endpoint),
          'x-bsky-search-v2-override': SEARCH_V2_FIXTURE_HEADER,
        },
      })
  assert.equal(searchPostsV2.posts.length, 20)

  for (const url of [profileView.avatar, profileView.banner]) {
    const image = new URL(url)
    assert.equal(image.origin, publicOrigin ?? new URL(network.bsky.url).origin,
      'Profile images must point to the Showcase AppView')
    const internalImage = new URL(image.pathname + image.search, network.bsky.url)
    const response = await fetch(internalImage, {signal: AbortSignal.timeout(5_000)})
    await response.arrayBuffer()
    assert(response.ok && response.headers.get('content-type')?.startsWith('image/'),
      `Local image response failed with HTTP ${response.status}`)
  }
  const answers = {
    timeline,
    thread,
    threadV2,
    profile: profileView,
    authorPosts: posts,
    authorMedia: media,
    searchPosts,
    searchPostsV2,
    searchActors,
  }
  assertPostDates(answers)
  return answers
}

/** Check post views anywhere in the response, including nested replies and quotes. */
export function assertPostDates(value: unknown): void {
  if (value === null || typeof value !== 'object') return
  const item = value as Record<string, unknown>
  if (typeof item.uri === 'string' && /^at:\/\/[^/]+\/app\.bsky\.feed\.post\//.test(item.uri) &&
      'author' in item && ('record' in item || 'value' in item)) {
    const record = (item.record ?? item.value) as {createdAt?: unknown} | null | undefined
    assert(typeof record?.createdAt === 'string', `Missing record.createdAt for ${item.uri}`)
    assert.equal(item.indexedAt, record.createdAt, `Post indexedAt differs from record.createdAt for ${item.uri}`)
  }
  for (const child of Object.values(item)) assertPostDates(child)
}

/** Sort object keys for comparison while preserving every field and array order. */
export function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize)
  if (value === null || typeof value !== 'object') return value

  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map(key => [key, normalize(record[key])]))
}
