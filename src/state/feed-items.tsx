import {createContext, useCallback, useContext, useRef, useState} from 'react'

type Registration = 'rows' | 'translations'
type MountedPost = Readonly<Record<Registration, number>>

type FeedItemsValue = {
  mounted: ReadonlyMap<string, MountedPost>
  seen: ReadonlySet<string>
  register: (uri: string, registration?: Registration) => () => void
  markSeen: (feed: object, uri: string) => boolean
}

const FeedItemsContext = createContext<FeedItemsValue | null>(null)

export function FeedItemsProvider({children}: React.PropsWithChildren) {
  const [mounted, setMounted] = useState<ReadonlyMap<string, MountedPost>>(
    () => new Map(),
  )
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set())
  // Impression events still fire once per mounted feed, including when
  // several viewability callbacks run before the next render.
  const seenByFeed = useRef(new WeakMap<object, Set<string>>())

  const register = useCallback<FeedItemsValue['register']>(
    (uri, registration = 'rows') => {
      setMounted(previous => {
        const counts = previous.get(uri) ?? {rows: 0, translations: 0}
        return new Map(previous).set(uri, {
          ...counts,
          [registration]: counts[registration] + 1,
        })
      })
      return () => {
        setMounted(previous => {
          const counts = previous.get(uri)
          if (!counts || counts[registration] === 0) return previous

          const next = new Map(previous)
          const updated = {
            ...counts,
            [registration]: counts[registration] - 1,
          }
          if (updated.rows === 0 && updated.translations === 0) {
            next.delete(uri)
          } else {
            next.set(uri, updated)
          }
          return next
        })
      }
    },
    [],
  )

  const markSeen = useCallback<FeedItemsValue['markSeen']>((feed, uri) => {
    let feedSeen = seenByFeed.current.get(feed)
    if (!feedSeen) {
      feedSeen = new Set()
      seenByFeed.current.set(feed, feedSeen)
    }
    if (feedSeen.has(uri)) return false

    feedSeen.add(uri)
    setSeen(previous =>
      previous.has(uri) ? previous : new Set(previous).add(uri),
    )
    return true
  }, [])

  return (
    <FeedItemsContext.Provider value={{mounted, seen, register, markSeen}}>
      {children}
    </FeedItemsContext.Provider>
  )
}

export function useFeedItems() {
  const value = useContext(FeedItemsContext)
  if (!value) {
    throw new Error('useFeedItems must be used within a FeedItemsProvider')
  }
  return value
}
