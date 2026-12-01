import {setTimeout as delay} from 'node:timers/promises'

import {describe, ios, rect, settled, waitShown} from './find.js'
import {FLING, FLINGS, IDLE, MIN_BAND, PRECISE, ROOT_DRAGS, TOP_METHOD} from './plan.js'

const platform = () => (ios() ? 'ios' : 'android')

export function rootDrags() {
  const count = ROOT_DRAGS[platform()]
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('lib/plan.js ROOT_DRAGS.' + platform() + ' is not filled')
  }
  return count
}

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
  await action.up({button: 0}).perform()
}

export async function flings(b, toward, count) {
  const y = fraction => Math.round(b.top + (b.bottom - b.top) * fraction)
  const [from, to] = toward === 'end' ? [FLING.from, FLING.to] : [FLING.to, FLING.from]
  for (let i = 0; i < count; i++) {
    await touch(b.x, y(from), y(to), FLING.ms)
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

export async function scrollEnd(b, rows) {
  await flings(b, 'end', FLINGS.down)
  await idle(rows)
}

// Thread, profile and media back to the top (TOP_METHOD), then a settle and the first-row check.
export async function scrollTop(list, b, rows, first) {
  if (TOP_METHOD[platform()][list] === 'statusBar') {
    const {width} = await browser.getWindowRect()
    await browser.action('pointer', {parameters: {pointerType: 'touch'}})
      .move({duration: 0, x: Math.round(width / 2), y: 10})
      .down({button: 0}).pause(100).up({button: 0}).perform()
  } else {
    await flings(b, 'top', FLINGS.up)
  }
  await idle(rows)
  await waitShown(first)
}

// The feed back to the top: a tap on the active Home tab scrolls it to the top and reloads it.
export async function feedTop(rows, first) {
  await (await waitShown({id: 'bottomBarHomeBtn'})).click()
  await idle(rows)
  await waitShown(first)
}

// The drags, then a settle on the root post (a tap on a moving list only stops it), then the
// whole post must sit inside the touch band, clear of the bars over and under the list.
export async function approachRoot(b, target) {
  await preciseDrags(b, rootDrags())
  const r = await settled(target)
  if (r.y < b.top || r.y + r.height > b.bottom) {
    throw new Error(describe(target) + ' not inside the touch band (y ' + r.y + '..' + (r.y + r.height) +
      ', band ' + b.top + '..' + b.bottom + ')')
  }
}
