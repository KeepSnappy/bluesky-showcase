import {ios, rect, waitShown} from './find.js'
import {COUNTS, MIN_BAND, PRECISE, SWIPE} from './plan.js'

export function counts() {
  const platform = ios() ? 'ios' : 'android'
  for (const [list, values] of Object.entries(COUNTS[platform])) {
    for (const [key, count] of Object.entries(values)) {
      if (!Number.isInteger(count) || count < 1) {
        throw new Error('lib/plan.js COUNTS.' + platform + '.' + list + '.' + key + ' is not filled')
      }
    }
  }
  return COUNTS[platform]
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

export async function swipes(b, toward, count) {
  const y = fraction => Math.round(b.top + (b.bottom - b.top) * fraction)
  const [from, to] = toward === 'end' ? [SWIPE.from, SWIPE.to] : [SWIPE.to, SWIPE.from]
  for (let i = 0; i < count; i++) {
    await touch(b.x, y(from), y(to), SWIPE.ms)
  }
}

export async function preciseDrags(b, count) {
  const y = fraction => Math.round(b.top + (b.bottom - b.top) * fraction)
  for (let i = 0; i < count; i++) {
    await touch(b.x, y(PRECISE.from), y(PRECISE.to), PRECISE.moveMs, PRECISE.holdMs)
  }
}

export async function scrollCycle(list, b, toward, target) {
  await swipes(b, toward, counts()[list][toward])
  await waitShown(target)
}

export async function approachRoot(b, target) {
  await preciseDrags(b, counts().root.drags)
  await waitShown({...target, full: true})
}
