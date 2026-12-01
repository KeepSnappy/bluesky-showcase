// pins: replay keys match the same route across request encodings
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {canonicalKey} from '../server.js'

test('sorts query names, retaining repeated values in order', () => {
  const key = canonicalKey('GET', '/xrpc/example%2Eread?z=last&actors=b&actors=a')
  assert.equal(key, 'GET /xrpc/example.read anon actors=b&actors=a&z=last')
  assert.equal(canonicalKey('GET', '/xrpc/example.read?actors=b&z=last&actors=a'), key)
  assert.notEqual(canonicalKey('GET', '/xrpc/example.read?actors=a&actors=b&z=last'), key)
})

test('normalizes space encoding and matches HEAD to GET', () => {
  assert.equal(
    canonicalKey('HEAD', '/xrpc/example?q=a+b'),
    canonicalKey('GET', '/xrpc/example?q=a%20b'),
  )
})

test('uses the authorization flag except for images', () => {
  assert.equal(canonicalKey('GET', '/img/a', {Authorization: 'Bearer fixture'}), 'GET /img/a anon ')
  assert.equal(canonicalKey('GET', '/profile', {authorization: 'Bearer fixture'}), 'GET /profile auth ')
  assert.equal(canonicalKey('GET', '/profile', {authorization: ''}), 'GET /profile anon ')
})

test('ignores query and body for POST and rejects unsupported methods', () => {
  assert.equal(canonicalKey('POST', '/xrpc/write?q=a', {}, '{"secret":1}'), 'POST /xrpc/write anon ')
  assert.equal(canonicalKey('DELETE', '/xrpc/write'), null)
})
