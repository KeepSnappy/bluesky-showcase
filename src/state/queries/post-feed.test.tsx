// catches: a Showcase Home Following feed that fails its last page by going on into a Discover feed the fixture has none of
import {type PropsWithChildren} from 'react'
import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {act, renderHook, waitFor} from '@testing-library/react-native'

import {PROD_DEFAULT_FEED} from '#/lib/constants'
import {DEFAULT_LOGGED_OUT_PREFERENCES} from '#/state/queries/preferences/const'
import {app} from '#/lexicons'
import {usePostFeedQuery} from './post-feed'

// The app-wide mock of `multiformats/cid` can't tell a CID from anything else.
jest.unmock('multiformats/cid')
let mockIsShowcase = false
jest.mock('#/env', () =>
  // A getter, so each test picks Showcase or not. (A getter in an object
  // literal with a spread is read once by the compiled spread.)
  Object.defineProperty({...jest.requireActual('#/env')}, 'IS_SHOWCASE', {
    get: () => mockIsShowcase,
  }),
)
jest.mock('#/state/preferences/languages', () => ({
  getAppLanguageAsContentLanguage: () => '',
  getContentLanguages: () => [],
}))
jest.mock('#/state/preferences/feed-tuners', () => ({
  useFeedTuners: () => [],
}))
const mockModerationOpts = {
  userDid: 'did:plc:viewer',
  prefs: DEFAULT_LOGGED_OUT_PREFERENCES.moderationPrefs,
  labelDefs: {},
}
jest.mock('#/state/preferences/moderation-opts', () => ({
  useModerationOpts: () => mockModerationOpts,
}))
jest.mock('#/state/queries/preferences', () => ({
  // Following pinned first makes it Home, which is what may fall back.
  usePreferencesQuery: () => ({
    data: {
      savedFeeds: [{pinned: true, value: 'following'}],
      interests: {tags: []},
    },
  }),
}))
jest.mock('#/state/session', () => ({
  useAppviewClient: () => mockClient,
  useSession: () => ({hasSession: true}),
}))
// The test turns the pages itself, one request each.
jest.mock('#/state/queries/util', () => ({
  ...jest.requireActual('#/state/queries/util'),
  useAutoPagination: jest.fn(),
}))
jest.mock('#/view/com/posts/PostFeedErrorMessage', () => ({
  KnownError: {FeedSignedInOnly: 'FeedSignedInOnly'},
}))

const DISCOVER = PROD_DEFAULT_FEED('whats-hot')

/**
 * The Showcase fixture's server: two pages of Following, and no Discover feed
 * (Caddy answers 404, which the client rejects).
 */
const mockClient = {
  did: 'did:plc:viewer',
  call: jest.fn(
    // Called from inside an await, so a throw here is a rejected request.
    (method: unknown, params: {feed?: string; cursor?: string}) => {
      if (method === app.bsky.feed.getTimeline) {
        const page = params.cursor ? 2 : 1
        return {
          cursor: page === 1 ? 'timeline:1' : undefined,
          feed: [feedItem(`timeline-${page}`)],
        }
      }
      if (method === app.bsky.feed.getFeed && params.feed === DISCOVER) {
        throw new Error('404 Not Found')
      }
      throw new Error('Unexpected request')
    },
  ),
}

function requested() {
  return mockClient.call.mock.calls.map(([method, params]) =>
    method === app.bsky.feed.getTimeline
      ? `timeline ${params.cursor}`
      : `getFeed ${params.feed}`,
  )
}

function feedItem(rkey: string) {
  return {
    post: {
      $type: 'app.bsky.feed.defs#postView',
      uri: `at://did:plc:author/app.bsky.feed.post/${rkey}`,
      cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm',
      author: {did: 'did:plc:author', handle: 'author.test', labels: []},
      record: {
        $type: 'app.bsky.feed.post',
        text: `Post ${rkey}`,
        createdAt: '2026-09-28T00:00:00.000Z',
      },
      indexedAt: '2026-09-28T00:00:00.000Z',
      labels: [],
    },
  } as unknown as app.bsky.feed.defs.FeedViewPost
}

async function renderFollowing() {
  const queryClient = new QueryClient({
    // As the app's client, which shares nothing between results.
    defaultOptions: {
      queries: {gcTime: Infinity, retry: false, structuralSharing: false},
    },
  })
  const wrapper = ({children}: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const hook = renderHook(() => usePostFeedQuery('following'), {wrapper})
  await waitFor(() => expect(hook.result.current.isSuccess).toBe(true))
  // The second page is Following's last.
  await act(() => hook.result.current.fetchNextPage())
  return hook
}

const dev = __DEV__

beforeAll(() => {
  notifyManager.setNotifyFunction(callback => {
    act(callback)
  })
})

beforeEach(() => {
  jest.clearAllMocks()
  // Release builds: Discover is only fetched outside __DEV__.
  Object.assign(globalThis, {__DEV__: false})
})

afterEach(() => {
  Object.assign(globalThis, {__DEV__: dev})
})

describe('Home Following, legacy feed query', () => {
  it('ends with Following in a Showcase build, oldest post included', async () => {
    mockIsShowcase = true
    const hook = await renderFollowing()

    await waitFor(() => expect(hook.result.current.hasNextPage).toBe(false))
    expect(requested()).toEqual(['timeline undefined', 'timeline timeline:1'])
    expect(hook.result.current.isFetchNextPageError).toBe(false)
    expect(
      hook.result.current.data?.pages.flatMap(page =>
        page.slices.flatMap(slice => slice.items.map(item => item.post.uri)),
      ),
    ).toEqual([
      'at://did:plc:author/app.bsky.feed.post/timeline-1',
      'at://did:plc:author/app.bsky.feed.post/timeline-2',
    ])
  })

  it('still falls back to Discover outside Showcase', async () => {
    mockIsShowcase = false
    const hook = await renderFollowing()

    expect(requested()).toEqual([
      'timeline undefined',
      'timeline timeline:1',
      `getFeed ${DISCOVER}`,
    ])
    // Against the fixture this is the reported failure: the last page is lost.
    await waitFor(() =>
      expect(hook.result.current.isFetchNextPageError).toBe(true),
    )
  })
})
