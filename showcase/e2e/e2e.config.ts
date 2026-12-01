import {mobile} from '@e2e-dev/mobile'
import type {DeviceClientConfig, DeviceProvider} from '@e2e-dev/mobile'
import type {E2EConfig} from 'e2e'

const bundleId = 'com.keepsnappy.showcase'

// A Simlock lease puts the simulator in its own device set, which agent-device
// does not search by default. With SIMLOCK_IOS_DEVICE_SET set, the iOS target
// drives exactly the leased UDID (E2E_IOS_DEVICE) inside that set.
function iosDevice(): string | DeviceProvider | undefined {
  const set = process.env.SIMLOCK_IOS_DEVICE_SET
  const udid = process.env.E2E_IOS_DEVICE
  if (!set) return udid
  if (!udid) throw new Error('SIMLOCK_IOS_DEVICE_SET needs E2E_IOS_DEVICE')
  // agent-device 0.21.22 sends a client's iosSimulatorDeviceSet with every
  // request, but its client config type does not list the field.
  const client = {iosSimulatorDeviceSet: set} as DeviceClientConfig
  return {
    name: 'simlock-device-set',
    async acquire() {
      return {id: udid, deviceId: udid, client}
    },
    async release() {},
  }
}

// A plain device string is matched as a phone's name, so a phone's serial
// (E2E_ANDROID_SERIAL, or ANDROID_SERIAL as KeepSnappy sets it) is pinned as
// the device id instead. Emulator serials work either way.
function androidDevice(): DeviceProvider | undefined {
  const serial = process.env.E2E_ANDROID_SERIAL ?? process.env.ANDROID_SERIAL
  if (!serial) return undefined
  // agent-device sends a client's `serial` with every request, which selects
  // the phone by serial; a provider lease needs a client config anyway.
  const client = {serial} as DeviceClientConfig
  return {
    name: 'android-serial',
    async acquire() {
      return {id: serial, deviceId: serial, client}
    },
    async release() {},
  }
}

export default {
  tests: ['tests/**/*.e2e.ts'],
  targets: [
    {
      name: 'ios',
      engine: mobile({platform: 'ios', device: iosDevice()}),
      app: {bundleId},
    },
    {
      name: 'android',
      engine: mobile({platform: 'android', device: androidDevice()}),
      app: {bundleId},
    },
  ],
  workers: 1,
  retries: 0,
  timeout: 300_000,
  launchTimeout: 180_000,
  actionTimeout: 30_000,
  assertionTimeout: 30_000,
  // Scripted steps only: no agent, no replay cache, nothing recorded while it
  // measures. Pass --trace retain-on-failure to keep a trace when debugging.
  cache: 'off',
  trace: 'off',
  video: 'off',
} satisfies E2EConfig
