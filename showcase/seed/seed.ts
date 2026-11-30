import {readFile} from 'node:fs/promises'

import type {AppBskyFeedPost, TestNetwork} from '../../dev-env/showcase-deps.ts'
import {
  SHOWCASE_FIXTURE_PASSWORD,
  SHOWCASE_READER_HANDLE,
} from '../../src/showcase/fixture.ts'
import {createFixtureAccount} from './fixture-account.ts'

export const SEARCH_QUERY = 'lumenfern'
// The app signs in with these two values (src/lib/hooks/useShowcaseSignIn.ts),
// so the seed and the app read one definition.
export const READER_HANDLE = SHOWCASE_READER_HANDLE
export const PROFILE_HANDLE = 'lumenfern-studio.test'
export const THREAD_ROOT_RANK = 28
export const FIXTURE_PASSWORD = SHOWCASE_FIXTURE_PASSWORD
const POST_COLLECTION = 'app.bsky.feed.post'
const EPOCH = Date.UTC(2025, 0, 12)
const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz'

const stations = [
  'Cinder', 'Drift', 'Glass', 'Moss', 'Paper', 'Quiet', 'Saffron',
]
const notebooks = [
  'Atlas', 'Lantern', 'Orchard', 'Quarry',
]
const observations = [
  'The first pencil marks show where the path wraps around the hill.',
  'Today the north window was bright enough to sketch by.',
  'The small bridge looks different from the far bank.',
  'I counted three turns between the workshop and the water.',
  'The evening light picked out the edge of the old path.',
  'The new map is easier to read with fewer labels.',
  'The rain left a clear line at the foot of the hill.',
  'The page is dry now, and the paint has settled.',
]

/** Encode a stable TID using microseconds since the epoch and clock ID zero. */
function recordKey(ms: number) {
  let value = BigInt(ms) * 1_000n * 1_024n
  let key = ''
  for (let digit = 0; digit < 13; digit++) {
    key = TID_ALPHABET[Number(value & 31n)] + key
    value >>= 5n
  }
  return key
}

export async function seed(network: TestNetwork) {
  const [avatar, landscape] = await Promise.all([
    readFile(new URL('../../assets/default-avatar.png', import.meta.url)),
    readFile(new URL('../../assets/images/welcome-modal-bg.jpg', import.meta.url)),
  ])
  const actorDids = new Set<string>()
  const indexedUris = {profile: [] as string[], follow: [] as string[], post: [] as string[]}
  let nextTime = EPOCH

  async function createUser(handle: string, displayName: string) {
    const {agent, did} = await createFixtureAccount(network, handle, FIXTURE_PASSWORD)
    const createdAt = new Date(Date.UTC(2025, 0, 1, actorDids.size)).toISOString()
    actorDids.add(did)
    const avatarUpload = await agent.uploadBlob(avatar, {encoding: 'image/png'})
    const bannerUpload = await agent.uploadBlob(landscape, {encoding: 'image/jpeg'})
    await agent.upsertProfile(() => ({
      displayName,
      description: 'A fictional account from the Showcase field notebooks.',
      createdAt,
      avatar: avatarUpload.data.blob,
      banner: bannerUpload.data.blob,
    }))
    indexedUris.profile.push(`at://${did}/app.bsky.actor.profile/self`)
    return {agent, did, createdAt, landscape: bannerUpload.data.blob}
  }

  const reader = await createUser(READER_HANDLE, 'Showcase Reader')
  const profile = await createUser(PROFILE_HANDLE, 'Lumenfern Studio')
  const authors = [profile]
  for (const station of stations) {
    for (const notebook of notebooks) {
      const handle = `${station}-${notebook}.test`.toLowerCase()
      authors.push(await createUser(handle, `${station} ${notebook} Notebook`))
    }
  }

  for (const author of authors.slice(0, 4)) {
    const ms = nextTime
    nextTime += 1_000
    const {data: {uri}} = await reader.agent.com.atproto.repo.createRecord({
      repo: reader.did,
      collection: 'app.bsky.graph.follow',
      rkey: recordKey(ms),
      record: {
        $type: 'app.bsky.graph.follow',
        subject: author.did,
        createdAt: new Date(ms).toISOString(),
      },
    })
    indexedUris.follow.push(uri)
  }
  await reader.agent.app.bsky.actor.putPreferences({
    preferences: [
      {
        $type: 'app.bsky.actor.defs#savedFeedsPrefV2',
        items: [{id: 'showcase-following', type: 'timeline', value: 'following', pinned: true}],
      },
      // Each reply has a distinct author, so the oldest-first thread has a fixed final row.
      {
        $type: 'app.bsky.actor.defs#threadViewPref',
        sort: 'oldest',
        prioritizeFollowedUsers: false,
      },
    ],
  })

  async function publish(
    author: typeof profile,
    fields: Pick<AppBskyFeedPost.Record, 'text' | 'reply' | 'embed'>,
  ) {
    const ms = nextTime
    nextTime += 1_000
    const record: AppBskyFeedPost.Record = {
      $type: POST_COLLECTION,
      ...fields,
      langs: ['en'],
      createdAt: new Date(ms).toISOString(),
    }
    const {data: {uri, cid}} = await author.agent.com.atproto.repo.createRecord({
      repo: author.did,
      collection: POST_COLLECTION,
      rkey: recordKey(ms),
      record,
    })
    indexedUris.post.push(uri)
    return {cid, uri}
  }

  let root: Awaited<ReturnType<typeof publish>> | undefined
  for (const [authorIndex, author] of authors.entries()) {
    for (let entry = authorIndex === 0 ? 1 : 0; entry < 20; entry++) {
      // Seven newer posts here and twenty from the last followed author.
      if (authorIndex === 2 && entry === 13) {
        root = await publish(profile, {
          text: 'The lumenfern field notebook is open. What did you see on the trail?',
        })
      }
      const observation = observations[(entry + authorIndex) % observations.length]
      const text = authorIndex === 0
        ? `lumenfern field note ${entry}. ${observation}`
        : `Notebook entry ${entry + 1}. ${observation}`
      await publish(author, {
        text,
        ...(authorIndex === 0 && entry <= 12
          ? {
              embed: {
                $type: 'app.bsky.embed.images',
                images: [{image: author.landscape, alt: 'An abstract landscape fixture'}],
              },
            }
          : {}),
      })
    }
  }
  if (!root) throw new Error('Missing seeded thread root')
  for (let index = 0; index < 20; index++) {
    // Reply authors outside Following keep newer replies from resurfacing the root.
    await publish(authors[index + 4], {
      text: `Trail observation ${index + 1}. ${observations[index % observations.length]}`,
      reply: {root, parent: root},
    })
  }

  await network.processAll(30_000)
  return {reader, profile, root, actorDids, indexedUris}
}
