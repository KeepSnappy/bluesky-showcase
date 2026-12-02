import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'

// DIDs derived offline from the public genesis operation in seed/fixture-account.ts.
const fixtureDids = {
  'showcase-reader.test': 'did:plc:3yai3rotz53sb23ajmex466k',
  'lumenfern-studio.test': 'did:plc:vbg7ak5t6dixpx35p6lvqos3',
  'cinder-atlas.test': 'did:plc:kcevel5weubgv266dyjizaef',
  'cinder-lantern.test': 'did:plc:3o7pyst6q6rnzjgu2ito73aa',
  'cinder-orchard.test': 'did:plc:7drio6k56dpquz4qhdcs3b5d',
  'cinder-quarry.test': 'did:plc:4wb5x5jkpnkzh4sxpxxh6wni',
  'drift-atlas.test': 'did:plc:khweuez5waiwl7rfnjs7jssf',
  'drift-lantern.test': 'did:plc:tw6pykj4v2ypoxnefql42vjz',
  'drift-orchard.test': 'did:plc:rgebaembblgtvaomhigx3x2i',
  'drift-quarry.test': 'did:plc:kguzlzvslw6bloxww5cmcrrl',
  'glass-atlas.test': 'did:plc:flo6ptlvtszyp6jyt6pkfipq',
  'glass-lantern.test': 'did:plc:l4nzsrbnnntfdtmwapzqskeq',
  'glass-orchard.test': 'did:plc:iscr3vnnx3ng7abf5jro5xnh',
  'glass-quarry.test': 'did:plc:ltrvntn7yvjcq4yftjjmyz6b',
  'moss-atlas.test': 'did:plc:ofnpd2vwjpiyccuwn6ycchqc',
  'moss-lantern.test': 'did:plc:iigvflfqk5om5sdqjmsve4q7',
  'moss-orchard.test': 'did:plc:ugu23t43vxkwaeacgcamuk7c',
  'moss-quarry.test': 'did:plc:2b73odtpxvqs74v6lwiy44ek',
  'paper-atlas.test': 'did:plc:gxyuznurgluanix52z7wwsmy',
  'paper-lantern.test': 'did:plc:q6ieyhv7xxbnnhqouxbfb7yc',
  'paper-orchard.test': 'did:plc:7abcxg4qmjxfag47u5g2h33d',
  'paper-quarry.test': 'did:plc:jrqc7h3ot6gsn4ucekfsxizn',
  'quiet-atlas.test': 'did:plc:7zmtmcvyolwmwzfbg7a7fykw',
  'quiet-lantern.test': 'did:plc:ll6fp5gjssomtbc7hbqa67wj',
  'quiet-orchard.test': 'did:plc:sff25oz4c77c7uekjqreynxk',
  'quiet-quarry.test': 'did:plc:vfoxce4x7dyeh6h5wm3v34eu',
  'saffron-atlas.test': 'did:plc:p3jhlhuj5bljm6xw7tjyctwg',
  'saffron-lantern.test': 'did:plc:wnxli2dkbvqizgfcvppi7li6',
  'saffron-orchard.test': 'did:plc:frdzkjtnitijxoxa65kk5et3',
  'saffron-quarry.test': 'did:plc:qrpgzmpvj4moqie35indudpj',
}

const READER_HANDLE = 'showcase-reader.test'
const PROFILE_HANDLE = 'lumenfern-studio.test'
export const POST_COLLECTION = 'app.bsky.feed.post'
const FOLLOW_COLLECTION = 'app.bsky.graph.follow'
const EPOCH = Date.UTC(2025, 0, 12)
const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz'
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

const stations = ['Cinder', 'Drift', 'Glass', 'Moss', 'Paper', 'Quiet', 'Saffron']
const notebooks = ['Atlas', 'Lantern', 'Orchard', 'Quarry']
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

function recordKey(time, offset = 0) {
  let value = BigInt(time) * 1_000n * 1_024n + BigInt(offset)
  let key = ''
  for (let digit = 0; digit < 13; digit++) {
    key = TID_ALPHABET[Number(value & 31n)] + key
    value >>= 5n
  }
  return key
}

function contentId(bytes, codec) {
  const digest = createHash('sha256').update(bytes).digest()
  const cid = Buffer.concat([Buffer.from([1, codec, 0x12, 0x20]), digest])
  let value = 0
  let bits = 0
  let encoded = 'b'
  for (const byte of cid) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      encoded += BASE32[(value >>> bits) & 31]
    }
  }
  if (bits) encoded += BASE32[(value << (5 - bits)) & 31]
  return encoded
}

/** Stable fixture CID for an XRPC record stub. */
export function mockCid(key) {
  return contentId(key, 0x71)
}

function loadImage(filename, mimeType) {
  const bytes = readFileSync(new URL(`./images/${filename}`, import.meta.url))
  const cid = contentId(bytes, 0x55)
  const blob = {$type: 'blob', ref: {$link: cid}, mimeType, size: bytes.length}
  return {bytes, cid, blob, mimeType}
}

export const avatar = loadImage('avatar.png', 'image/png')
export const landscape = loadImage('landscape.jpg', 'image/jpeg')

export function buildSeed(volume = 0) {
  if (!Number.isSafeInteger(volume) || volume < 0) {
    throw new RangeError('Volume must be a nonnegative whole number')
  }
  const users = []
  const posts = []
  const mediaPosts = []
  const replies = []
  let nextTime = EPOCH

  function createUser(handle, displayName) {
    const createdAt = new Date(Date.UTC(2025, 0, 1, users.length)).toISOString()
    const user = {
      did: fixtureDids[handle],
      handle,
      displayName,
      description: 'A fictional account from the Showcase field notebooks.',
      createdAt,
    }
    users.push(user)
    return user
  }

  const reader = createUser(READER_HANDLE, 'Showcase Reader')
  const profile = createUser(PROFILE_HANDLE, 'Lumenfern Studio')
  const authors = [profile]
  for (const station of stations) {
    for (const notebook of notebooks) {
      authors.push(createUser(`${station}-${notebook}.test`.toLowerCase(), `${station} ${notebook} Notebook`))
    }
  }

  const follows = authors.slice(0, 4).map(({did: subject}) => {
    const time = nextTime
    nextTime += 1_000
    return {
      uri: `at://${reader.did}/${FOLLOW_COLLECTION}/${recordKey(time)}`,
      subject,
      createdAt: new Date(time).toISOString(),
    }
  })
  const preferences = [
    {
      $type: 'app.bsky.actor.defs#savedFeedsPrefV2',
      items: [{id: 'showcase-following', type: 'timeline', value: 'following', pinned: true}],
    },
    {
      $type: 'app.bsky.actor.defs#threadViewPref',
      sort: 'oldest',
      prioritizeFollowedUsers: false,
    },
  ]

  function publish(author, fields, time = nextTime, keyOffset = 0) {
    const rkey = recordKey(time, keyOffset)
    const uri = `at://${author.did}/${POST_COLLECTION}/${rkey}`
    const record = {
      $type: POST_COLLECTION,
      ...fields,
      langs: ['en'],
      createdAt: new Date(time).toISOString(),
    }
    const post = {uri, cid: mockCid(uri), rkey, author, record}
    posts.push(post)
    if (record.embed) mediaPosts.push(post)
    return post
  }

  function publishOriginal(author, fields) {
    const post = publish(author, fields)
    nextTime += 1_000
    return post
  }

  let root
  for (const [authorIndex, author] of authors.entries()) {
    for (let entry = authorIndex === 0 ? 1 : 0; entry < 20; entry++) {
      if (authorIndex === 2 && entry === 13) {
        root = publishOriginal(profile, {
          text: 'The lumenfern field notebook is open. What did you see on the trail?',
        })
      }
      const observation = observations[(entry + authorIndex) % observations.length]
      const text = authorIndex === 0
        ? `lumenfern field note ${entry}. ${observation}`
        : `Notebook entry ${entry + 1}. ${observation}`
      const fields = {text}
      if (authorIndex === 0 && entry <= 12) {
        fields.embed = {
          $type: 'app.bsky.embed.images',
          images: [{image: landscape.blob, alt: 'An abstract landscape fixture'}],
        }
      }
      publishOriginal(author, fields)
    }
  }

  const rootRef = {uri: root.uri, cid: root.cid}
  for (let index = 0; index < 20; index++) {
    replies.push(publishOriginal(authors[index + 4], {
      text: `Trail observation ${index + 1}. ${observations[index % observations.length]}`,
      reply: {root: rootRef, parent: rootRef},
    }))
  }

  // Put extra Following rows below the thread root and above the oldest post.
  const fillerTime = Date.parse(root.record.createdAt) - 1
  const gap = 999
  for (let index = 0; index < volume; index++) {
    const time = fillerTime - index % gap
    const keyOffset = 1 + Math.floor(index / gap)
    publish(authors[1], {
      text: `Extra field note ${index + 1}. ${observations[index % observations.length]}`,
    }, time, keyOffset)
  }

  return {users, reader, profile, follows, preferences, posts, root, replies, mediaPosts}
}
