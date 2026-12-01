import {type AtUriString} from '@atproto/syntax'
import {type InfiniteData, type QueryClient} from '@tanstack/react-query'

import {RQKEY_ROOT as FEED_QUERY_ROOT} from '#/state/queries/post-feed'
import {
  type ApiThreadItem,
  postThreadQueryKeyRoot,
} from '#/state/queries/usePostThread/types'
import {app} from '#/lexicons'
import * as bsky from '#/types/bsky'

type Post = app.bsky.feed.defs.PostView
type FeedData = InfiniteData<{feed: app.bsky.feed.defs.FeedViewPost[]}>

/** Keep untouched pages and queries on their existing references. */
function mapChanged<T>(items: T[], map: (item: T) => T): T[] {
  const next = items.map(map)
  return items.some((item, index) => item !== next[index]) ? next : items
}

export function syncCachedPostLike(
  client: QueryClient,
  uri: string,
  likeUri: 'pending' | undefined,
) {
  function mapPost<T extends Post>(post: T): T {
    if (post.uri !== uri || post.viewer?.like === likeUri) return post
    const delta = Number(Boolean(likeUri)) - Number(Boolean(post.viewer?.like))
    return {
      ...post,
      likeCount: Math.max(0, (post.likeCount ?? 0) + delta),
      viewer: {
        ...post.viewer,
        // The optimistic sentinel is replaced by the mutation's finalized shadow.
        like: likeUri as AtUriString | undefined,
      },
    }
  }

  client.setQueriesData<{thread: ApiThreadItem[]}>(
    {queryKey: [postThreadQueryKeyRoot]},
    data => {
      if (!data) return
      const thread = mapChanged(data.thread, item => {
        if (!bsky.isType(app.bsky.unspecced.defs.threadItemPost, item.value)) {
          return item
        }
        const post = mapPost(item.value.post)
        return post === item.value.post
          ? item
          : {...item, value: {...item.value, post}}
      })
      if (thread !== data.thread) return {...data, thread}
    },
  )

  client.setQueriesData<FeedData>({queryKey: [FEED_QUERY_ROOT]}, data => {
    if (!data?.pages) return
    const pages = mapChanged(data.pages, page => {
      const feed = mapChanged(page.feed, item => {
        const post = mapPost(item.post)
        let reply = item.reply
        if (reply) {
          const parent = bsky.isType(app.bsky.feed.defs.postView, reply.parent)
            ? mapPost(reply.parent)
            : reply.parent
          const root = bsky.isType(app.bsky.feed.defs.postView, reply.root)
            ? mapPost(reply.root)
            : reply.root
          if (root !== reply.root || parent !== reply.parent) {
            reply = {...reply, parent, root}
          }
        }
        return post === item.post && reply === item.reply
          ? item
          : {...item, post, reply}
      })
      return feed === page.feed ? page : {...page, feed}
    })
    if (pages !== data.pages) return {...data, pages}
  })
}
