import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

import type {TestNetwork} from '../../dev-env/showcase-deps.ts'
import type {seed} from './seed.ts'

/** Align the fixture's live AppView timestamps before the reset reports ready. */
export async function fixAppViewDates(
  network: TestNetwork,
  {actorDids, indexedUris}: Pick<Awaited<ReturnType<typeof seed>>, 'actorDids' | 'indexedUris'>,
) {
  const appViewDb = network.bsky.db
  const dids = [...actorDids]
  const uris = Object.values(indexedUris).flat()
  const deadline = performance.now() + 30_000

  // processAll drains work already queued by the firehose. Wait for the actual
  // records too, in case the last commits had not arrived when it drained.
  for (;;) {
    const rows = await appViewDb.db.selectFrom('record').select('uri')
      .where('uri', 'in', uris).execute()
    if (rows.length === uris.length) break
    if (performance.now() >= deadline) {
      const present = new Set(rows.map(({uri}) => uri))
      const missing = uris.filter(uri => !present.has(uri))
      throw new Error(`AppView did not index ${missing.length} fixture records: ${missing.slice(0, 5).join(', ')}`)
    }
    await delay(100)
  }
  // Finish the same events' actor updates and background indexing work.
  await network.bsky.sub.processAll()

  // The local dataplane reads these rows directly. It has no Redis view entries
  // to evict, and the reset keeps the shared Redis keyspace untouched.
  await appViewDb.db.transaction().execute(async db => {
    // This seed has no reposts, but the same feed paths hydrate repost reasons.
    const reposts = await db.selectFrom('repost').select('uri').where('creator', 'in', dids).execute()
    const recordUris = {...indexedUris, repost: reposts.map(({uri}) => uri)}

    for (const table of ['post', 'follow', 'profile', 'repost'] as const) {
      const rows = recordUris[table]
      if (rows.length === 0) continue
      // For posts (including replies), reposts and follows, sortAt is generated
      // by PostgreSQL as least(createdAt, indexedAt).
      const changed = await db.updateTable(table)
        .set(eb => ({indexedAt: eb.ref('createdAt')}))
        .where('uri', 'in', rows).executeTakeFirst()
      assert.equal(changed.numUpdatedRows, BigInt(rows.length), `Missing fixture ${table} rows`)

      // Dataplane view hydration reads indexedAt from the generic record table.
      const records = await db.updateTable('record').from(table)
        .set(eb => ({indexedAt: eb.ref(`${table}.createdAt`)}))
        .whereRef('record.uri', '=', `${table}.uri`)
        .where('record.uri', 'in', rows).executeTakeFirst()
      assert.equal(records.numUpdatedRows, BigInt(rows.length), `Missing ${table} record rows`)

      if (table === 'post' || table === 'repost') {
        const feed = await db.updateTable('feed_item').from(table)
          .set(eb => ({sortAt: eb.ref(`${table}.createdAt`)}))
          .whereRef('feed_item.uri', '=', `${table}.uri`)
          .where('feed_item.uri', 'in', rows).executeTakeFirst()
        assert.equal(feed.numUpdatedRows, BigInt(rows.length), `Missing ${table} feed items`)
      }
    }

    // Actor search paginates by actor.indexedAt. Actor views get their
    // createdAt from the seeded profile record in the generic record table.
    const actors = await db.updateTable('actor').from('profile')
      .set(eb => ({indexedAt: eb.ref('profile.createdAt')}))
      .whereRef('actor.did', '=', 'profile.creator')
      .where('profile.uri', 'in', indexedUris.profile)
      .where('actor.did', 'in', dids).executeTakeFirst()
    assert.equal(actors.numUpdatedRows, BigInt(dids.length), 'Missing fixture actors')
  })
}
