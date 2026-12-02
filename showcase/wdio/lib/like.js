import {setTimeout as delay} from 'node:timers/promises'

import {ios, settled, waitShown} from './find.js'
import {IDLE, POLL_MS, READY_MS} from './plan.js'

// Journey v6 (SHOWCASE_LIKE=1, W095 FLING-SPEC.md): like and unlike the thread's root post after
// thread.top. Off by default: the fixture VM does not register the like, so v6 runs only against a
// server that takes the write. The button exposes its state only in its label ("Like (n likes)" /
// "Unlike (n likes)"), localized on the device: English and Polish (the S23) are read, any other
// language fails loudly.
const LIKED = /^(Unlike|Nie lubię) \(/
const NOT_LIKED = /^(Like|Polub) \(/

function liked(label) {
  if (LIKED.test(label)) return true
  if (NOT_LIKED.test(label)) return false
  throw new Error('like button label in an unknown language: ' + label)
}

function likeCount(label) {
  return Number((label.match(/\((\d+)/) ?? [])[1] ?? NaN)
}

async function likeLabel(el) {
  return String(await el.getAttribute(ios() ? 'label' : 'content-desc'))
}

async function waitLabel(sel, ok, what) {
  const deadline = performance.now() + READY_MS
  let label
  do {
    label = await likeLabel(await waitShown(sel)).catch(() => '')
    if (label && ok(label)) return
    await delay(POLL_MS)
  } while (performance.now() < deadline)
  throw new Error('like button not ' + what + ' within ' + READY_MS + ' ms (label: ' + label + ')')
}

export function defineLike() {
  const likeBtn = {id: 'likeBtn', in: 'postThreadItem-by-lumenfern-studio.test'}
  let startLabel
  let startCount

  it('nav: root not liked', async () => {
    startLabel = await likeLabel(await waitShown(likeBtn))
    if (liked(startLabel)) throw new Error('root already liked at start (' + startLabel + ')')
    startCount = likeCount(startLabel)
  })

  it('like', async () => {
    await settled(likeBtn, IDLE.maxMs)
    await (await waitShown(likeBtn)).click()
    await waitLabel(likeBtn, label => liked(label) && likeCount(label) === startCount + 1, 'liked')
  })

  it('unlike', async () => {
    // Liking inserts a row below the root and can move the button.
    await settled(likeBtn, IDLE.maxMs)
    await (await waitShown(likeBtn)).click()
    await waitLabel(likeBtn, label => label === startLabel, 'back to "' + startLabel + '"')
  })
}
