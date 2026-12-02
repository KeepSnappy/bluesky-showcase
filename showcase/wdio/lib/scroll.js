import {setTimeout as delay} from 'node:timers/promises'

import {describe, findShown, ios, rect, settled, waitShown} from './find.js'
import {appendFileSync} from 'node:fs'

import {DRAG, IDLE, MIN_BAND, PRECISE, ROOT_MAX_DRAGS, SCROLLS, TOP_TAP} from './plan.js'

const platform = () => (ios() ? 'ios' : 'android')

export async function band(listId, barId) {
  const list = await rect(await waitShown({id: listId}))
  const bar = await rect(await waitShown({id: barId}))
  const home = await rect(await waitShown({id: 'bottomBarHomeBtn'}))
  const top = Math.max(list.y, bar.y + bar.height)
  const bottom = Math.min(list.y + list.height, home.y)
  if (bottom - top < MIN_BAND) {
    throw new Error(listId + ': touch band only ' + (bottom - top) + ' tall')
  }
  return {x: Math.round(list.x + list.width / 2), top, bottom}
}

async function touch(x, y1, y2, moveMs, holdMs = 0) {
  const action = browser.action('pointer', {parameters: {pointerType: 'touch'}})
    .move({duration: 0, x, y: y1})
    .down({button: 0})
    .move({duration: moveMs, x, y: y2})
  if (holdMs) action.pause(holdMs)
  // Each gesture lifts its finger itself, so no releaseActions (DELETE /actions): an older
  // XCUITest (BrowserStack's iPhone 15 Pro, 12-01) does not have that route.
  await action.up({button: 0}).perform(true)
}

export async function drags(b, toward, count, drag = DRAG) {
  const y = fraction => Math.round(b.top + (b.bottom - b.top) * fraction)
  const [from, to] = toward === 'end' ? [drag.from, drag.to] : [drag.to, drag.from]
  for (let i = 0; i < count; i++) {
    await touch(b.x, y(from), y(to), drag.moveMs, drag.holdMs)
  }
}

// Settle: the list's first shown row has the same rect in two reads IDLE.gapMs apart.
export async function idle(rows, ms = IDLE.maxMs) {
  const deadline = performance.now() + ms
  let row = await waitShown(rows)
  let last = await rect(row).catch(() => null)
  for (;;) {
    await delay(IDLE.gapMs)
    let next = await rect(row).catch(() => null)
    if (!next) {
      row = await waitShown(rows)
      next = await rect(row).catch(() => null)
    }
    if (last && next && ['x', 'y', 'width', 'height'].every(key => next[key] === last[key])) return next
    if (performance.now() >= deadline) throw new Error(rows.in + ' did not settle')
    last = next
  }
}

export async function preciseDrags(b, count) {
  const y = fraction => Math.round(b.top + (b.bottom - b.top) * fraction)
  for (let i = 0; i < count; i++) {
    await touch(b.x, y(PRECISE.from), y(PRECISE.to), PRECISE.moveMs, PRECISE.holdMs)
  }
}

export async function scrollEnd(b, rows, drag = DRAG) {
  await drags(b, 'end', SCROLLS.down, drag)
  await idle(rows)
}

// Back to the top: a tap on the app's own control when the list has one (TOP_TAP), else
// SCROLLS.up drags; then a settle, the first-row y and the first-row check.
export async function scrollTop(list, b, rows, first) {
  const tap = TOP_TAP[list]
  if (tap) {
    const target = {id: tap}
    // A moving pager header can attribute the same tap to a different component.
    if (list !== 'feed') await settled(target, IDLE.maxMs)
    await (await waitShown(target)).click()
  } else {
    await drags(b, 'top', SCROLLS.up)
  }
  await idle(rows)
  recordY(list, 'top', await rect(await waitShown(first)))
}

// WDIO_Y_OUT: each list's first-row y when the list first shows and after its way back to the top.
export function recordY(list, phase, r) {
  record({list, phase, y: r.y})
}

function record(row) {
  const out = process.env.WDIO_Y_OUT
  if (out) appendFileSync(out, JSON.stringify(row) + '\n')
}

// From the settled top of the feed, one precise drag at a time (no momentum) until the root post
// sits whole inside the touch band, at most ROOT_MAX_DRAGS; then a settle on it (a tap on a moving
// list only stops it). The drag count goes to WDIO_Y_OUT so runs can be compared.
export async function approachRoot(b, target) {
  for (let n = 1; n <= ROOT_MAX_DRAGS; n++) {
    await preciseDrags(b, 1)
    const el = await findShown(target)
    const r = el && await rect(el).catch(() => null)
    if (r && r.y >= b.top && r.y + r.height <= b.bottom) {
      const done = await settled(target, IDLE.maxMs)
      if (done.y >= b.top && done.y + done.height <= b.bottom) {
        record({list: 'root', drags: n, y: done.y})
        return
      }
    }
  }
  throw new Error(describe(target) + ' not inside the touch band after ' + ROOT_MAX_DRAGS + ' drags')
}
