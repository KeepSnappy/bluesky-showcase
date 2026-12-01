import {readFileSync} from 'node:fs'

import {ios, waitShown} from './find.js'
import {SCHEME} from './plan.js'
import {activate, deepLink, terminate} from './session.js'

export function readTokens(path = process.env.KEEPSNAPPY_TOKENS_JS) {
  const text = readFileSync(path, 'utf8')
  function pick(name) {
    const match = text.match(new RegExp('output\\.' + name + '\\s*=\\s*(.+);\\s*$', 'm'))
    return match ? JSON.parse(match[1]) : undefined
  }
  return {
    tokens: pick('keepsnappyTokens') ?? {},
    linkArgs: pick('keepsnappyLinkArgs') ?? 'ttl=3600&profile=1&diag=1',
  }
}

export async function beginRun(token, linkArgs) {
  await terminate()
  await activate()
  await waitShown({id: 'HomeScreen'})
  await deepLink(SCHEME + 'devtools/keepsnappy?activate=1&' + linkArgs + '&runToken=' + token)
  await browser.pause(2000)
  await terminate()
  await activate()
  await waitShown({id: 'HomeScreen'})
}

export async function endRun() {
  await deepLink(SCHEME + 'devtools/keepsnappy?flush=1&activate=0')
  const selector = ios()
    ? '~keepsnappy.flushed'
    : 'android=new UiSelector().description("keepsnappy.flushed")'
  const element = await $(selector)
  await element.waitForExist({timeout: 345_000, interval: 500})
  const status = String(await element.getAttribute(ios() ? 'label' : 'text')).trim()
  if (status !== 'ok') throw new Error('KeepSnappy flush answered "' + status + '"')
}
