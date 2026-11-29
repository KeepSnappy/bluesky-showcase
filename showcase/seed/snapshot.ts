import assert from 'node:assert/strict'

import type {TestNetwork} from '../../dev-env/showcase-deps.ts'
import {SEARCH_QUERY, type seed} from './seed.ts'

export const SEARCH_V2_FIXTURE_HEADER = 'showcase-local-search'

type Fixtures = Awaited<ReturnType<typeof seed>>

export async function capture(network: TestNetwork, fixtures: Fixtures, publicOrigin?: string) {
  const {reader, root, profile} = fixtures
  const {agent} = reader
  agent.setHeader('atproto-proxy', `${network.bsky.serverDid}#bsky_appview`)
  const {data: first} = await agent.getTimeline({limit: 30})
  assert(first.cursor, 'Following needs a second page')
  const {data: second} = await agent.getTimeline({limit: 30, cursor: first.cursor})
  assert.equal(first.feed.length, 30)
  assert.equal(second.feed.length, 30)
  assert.equal(new Set([...first.feed, ...second.feed].map(({post}) => post.uri)).size, 60)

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
  const {data: posts} = await agent.getAuthorFeed({
    actor: profile.did,
    filter: 'posts_no_replies',
    limit: 30,
  })
  assert.equal(posts.feed.length, 20)
  const {data: media} = await agent.getAuthorFeed({
    actor: profile.did,
    filter: 'posts_with_media',
    limit: 30,
  })
  assert.equal(media.feed.length, 12)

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
  return {
    timeline: [first, second],
    thread,
    threadV2,
    profile: profileView,
    authorPosts: posts,
    authorMedia: media,
    searchPosts,
    searchPostsV2,
    searchActors,
  }
}

/** Preserve response order and fixture content while removing known reset metadata. */
export function normalize(value: unknown, fixtures: Pick<Fixtures, 'users' | 'replyCids'>): unknown {
  if (typeof value === 'string') {
    const replyUri = fixtures.replyCids.get(value)
    if (replyUri) return `reply-cid:${normalize(replyUri, fixtures)}`
    return value.replace(/did:plc:[a-z2-7]{24}/g, did => fixtures.users.get(did) ?? did)
  }
  if (Array.isArray(value)) return value.map(item => normalize(item, fixtures))
  if (value === null || typeof value !== 'object') return value

  const record = value as Record<string, unknown>
  const isFixtureActor = typeof record.did === 'string' &&
    typeof record.handle === 'string' && fixtures.users.has(record.did)
  return Object.fromEntries(Object.keys(record).sort().map(key => {
    const field = record[key]
    if (key === 'cursor' && typeof field === 'string') return [key, '<cursor>']
    if (key === 'indexedAt' || (key === 'createdAt' && isFixtureActor)) {
      return [key, '<server timestamp>']
    }
    return [key, normalize(field, fixtures)]
  }))
}
