import {setTimeout as delay} from 'node:timers/promises'

import {ios, rect, waitShown} from './find.js'
import {FLING, FLINGS, IDLE, MIN_BAND, PRECISE, ROOT_DRAGS, TOP_FLINGS} from './plan.js'

const platform = () => (ios() ? 'ios' : 'android')

export function flingCount(list, toward) {
  if (toward === 'end') return FLINGS.end
  return TOP_FLINGS[platform()][list] ?? FLINGS.top
}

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

export async function scrollEnd(list, b, rows) {
  await flings(b, 'end', flingCount(list, 'end'))
  await idle(rows)
}

export async function scrollTop(list, b, rows, first) {
  await flings(b, 'top', flingCount(list, 'top'))
  await idle(rows)
  await waitShown(first)
}

export async function approachRoot(b, target) {
  await preciseDrags(b, rootDrags())
  await waitShown({...target, full: true})
}
