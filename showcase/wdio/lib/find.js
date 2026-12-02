import {setTimeout as delay} from 'node:timers/promises'

import {POLL_MS, READY_MS, SETTLE} from './plan.js'

const RE = /[\\()[\]*+?|^$]/
export const ios = () => browser.isIOS

export function loc({id, re}) {
  if (ios()) {
    if (id !== undefined && !RE.test(id)) return '~' + id
    return "-ios predicate string:name MATCHES '(?is)" + (re ?? id) + "'"
  }
  if (id !== undefined) return 'android=new UiSelector().resourceId("' + id + '")'
  return 'android=new UiSelector().resourceIdMatches("(?is)' + re + '")'
}

let windowRect

export async function rect(el) {
  return browser.getElementRect(el.elementId)
}

async function onScreen(el, full) {
  windowRect ??= await browser.getWindowRect()
  let bounds
  try {
    bounds = await rect(el)
  } catch {
    return false
  }
  const {x, y, width, height} = bounds
  if (!(width > 0 && height > 0)) return false
  if (full) {
    return x >= 0 && y >= 0 &&
      x + width <= windowRect.width && y + height <= windowRect.height
  }
  return x < windowRect.width && y < windowRect.height &&
    x + width > 0 && y + height > 0
}

// A selector has one of id or re, an optional parent list id in 'in',
// and an optional 'full' flag for a row that must be entirely on screen.
export async function findShown(sel) {
  let scope = browser
  if (sel.in) {
    scope = await findShown({id: sel.in})
    if (!scope) return null
  }
  for (const el of await scope.$$(loc(sel))) {
    if (await onScreen(el, sel.full)) return el
  }
  return null
}

async function waitFor(sel, ms, shown) {
  const deadline = performance.now() + ms
  do {
    const el = await findShown(sel)
    if (Boolean(el) === shown) return el
    const remaining = deadline - performance.now()
    if (remaining <= 0) break
    await delay(Math.min(POLL_MS, remaining))
  } while (performance.now() < deadline)
  const reason = shown ? 'not visible within' : 'still visible after'
  throw new Error(describe(sel) + ' ' + reason + ' ' + ms + ' ms')
}

export function waitShown(sel, ms = READY_MS) {
  return waitFor(sel, ms, true)
}

export function waitGone(sel, ms = READY_MS) {
  return waitFor(sel, ms, false)
}

// Read two matching rectangles, or require both y samples within 1 px of a known position.
export async function settled(sel, ms = SETTLE.maxMs, expectedY) {
  const deadline = performance.now() + ms
  let last = await rect(await waitShown(sel, ms))
  while (performance.now() + SETTLE.gapMs < deadline) {
    await delay(SETTLE.gapMs)
    const next = await rect(await waitShown(sel, Math.max(0, deadline - performance.now())))
    if (performance.now() >= deadline) break
    const matches = expectedY === undefined
      ? ['x', 'y', 'width', 'height'].every(key => next[key] === last[key])
      : [last, next].every(bounds => Math.abs(bounds.y - expectedY) <= 1)
    if (matches) return next
    last = next
  }
  const reason = expectedY === undefined
    ? ' still moving'
    : ' did not settle at y=' + expectedY + ' (last y=' + last.y + ')'
  throw new Error(describe(sel) + reason + ' after ' + ms + ' ms')
}

export function describe({id, re, in: list}) {
  return [id && 'id=' + id, re && 're=' + re, list && 'in=' + list]
    .filter(Boolean)
    .join(' ')
}
