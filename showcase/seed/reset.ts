import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {writeSync} from 'node:fs'
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises'
import {createConnection} from 'node:net'
import {join, resolve} from 'node:path'

import type {TestNetwork} from '../../dev-env/showcase-deps.ts'
import {fixAppViewDates} from './fix-appview-dates.ts'

const PDS_PORT = 3000
const PLC_PORT = 3001
const APPVIEW_PORT = 3002
const POSTGRES_PORT = 5433
const REDIS_PORT = 6380
const OUTPUT = process.env.SHOWCASE_EVIDENCE_DIR ??
  resolve(import.meta.dirname, '../../../s1-evidence')
const DB_URL = 'postgresql://pg:password@127.0.0.1:5433/showcase_s1'
const VM_APPVIEW_PROXY = 'http://127.0.0.1:3100'

/** Probe TCP without reading or touching the service's data. */
function portIsListening(port: number) {
  return new Promise<boolean>((resolve, reject) => {
    const socket = createConnection({host: '127.0.0.1', port})
    socket.setTimeout(1_000, () => {
      socket.destroy()
      reject(new Error(`TCP probe timed out on port ${port}`))
    })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', error => {
      if ((error as NodeJS.ErrnoException).code === 'ECONNREFUSED') resolve(false)
      else reject(error)
    })
  })
}

async function main() {
  const mode = process.argv[2] ?? '--serve'
  assert(process.argv.length <= 3 && (mode === '--serve' || mode === '--verify'),
    'Usage: node --experimental-strip-types showcase/seed/reset.ts [--serve|--verify]')
  if (mode === '--verify') {
    const {checkSeed} = await import('./check-seed.ts')
    await checkSeed()
  }
  const publicOrigin = process.env.SHOWCASE_ORIGIN
  assert(await portIsListening(POSTGRES_PORT),
    'Provide a dedicated Showcase PostgreSQL test instance at 127.0.0.1:5433')
  assert(await portIsListening(REDIS_PORT),
    'Provide a dedicated Showcase Redis test instance at 127.0.0.1:6380')
  if (publicOrigin) {
    assert(await portIsListening(3100), 'Start the VM AppView proxy on 127.0.0.1:3100')
  }
  for (const port of [PDS_PORT, PLC_PORT, APPVIEW_PORT]) {
    assert(!(await portIsListening(port)), `Showcase port ${port} is already in use`)
  }

  process.umask(0o077)
  process.env.REDIS_HOST = `127.0.0.1:${REDIS_PORT}`
  await mkdir(OUTPUT, {recursive: true})
  const evidence = await mkdtemp(join(OUTPUT, 'run-'))
  const {Database, TestNetwork} = await import('../../dev-env/showcase-deps.ts')
  const {seed} = await import('./seed.ts')
  const {capture, normalize, SEARCH_V2_FIXTURE_HEADER} = await import('./snapshot.ts')

  const stopped = new Promise<void>(resolve => {
    process.once('SIGINT', resolve)
    process.once('SIGTERM', resolve)
  })

  async function resetAndSeed(label: string) {
    const started = performance.now()
    const initialUsage = process.resourceUsage()
    const schema = publicOrigin ? 'showcase_vm' : 'showcase_s_' + randomBytes(8).toString('hex')
      .replace(/[0-9]/g, digit => String.fromCharCode(103 + Number(digit)))
    const work = await mkdtemp(join(evidence, 'runtime-'))
    process.env.TMPDIR = work
    const db = new Database({url: DB_URL})
    const dropSchemas = async () => {
      for (const prefix of ['appview', 'bsync', 'ozone']) {
        await db.db.schema.dropSchema(`${prefix}_${schema}`).ifExists().cascade().execute()
      }
    }
    let network: TestNetwork | undefined
    try {
      // Reclaim the dedicated VM database schemas after a forced stop.
      if (publicOrigin) await dropSchemas()
      const imageOrigin = publicOrigin ?? `http://localhost:${APPVIEW_PORT}`
      network = await TestNetwork.create({
        dbPostgresUrl: DB_URL,
        dbPostgresSchema: schema,
        pds: {
          port: PDS_PORT,
          hostname: 'localhost',
          bskyAppViewCdnUrlPattern: `${imageOrigin}/img/%s/plain/%s/%s`,
          ...(publicOrigin ? {
            bskyAppViewUrl: VM_APPVIEW_PROXY,
            jwtSecret: randomBytes(32).toString('hex'),
          } : {}),
        },
        plc: {port: PLC_PORT},
        bsky: {
          port: APPVIEW_PORT,
          publicUrl: imageOrigin,
          rolodexUrl: undefined,
          searchV2OverrideHeader: SEARCH_V2_FIXTURE_HEADER,
        },
      })
      const fixtures = await seed(network)
      await fixAppViewDates(network, fixtures)
      const usage = process.resourceUsage()
      console.log('Ready', {
        pid: process.pid,
        pds: network.pds.url,
        appview: network.bsky.url,
        appviewDid: network.bsky.serverDid,
        seedMs: Math.round(performance.now() - started),
        rssMiB: Math.round(process.memoryUsage().rss / 2 ** 20),
        seedCpuMs: Math.round((
          usage.userCPUTime - initialUsage.userCPUTime +
          usage.systemCPUTime - initialUsage.systemCPUTime
        ) / 1_000),
      })
      if (mode === '--serve') {
        if (process.env.NOTIFY_SOCKET) execFileSync('/usr/bin/systemd-notify', ['--ready'])
        await stopped
        return
      }

      const answers = await capture(network, fixtures, publicOrigin)
      const raw = JSON.stringify(answers, null, 2) + '\n'
      const normalized = JSON.stringify(normalize(answers), null, 2) + '\n'
      await writeFile(join(evidence, `${label}.raw.json`), raw)
      await writeFile(join(evidence, `${label}.normalized.json`), normalized)
      return {raw, normalized}
    } finally {
      try {
        await network?.close()
      } finally {
        try {
          await dropSchemas()
        } finally {
          await db.close()
          await rm(work, {recursive: true, force: true})
        }
      }
    }
  }

  const first = await resetAndSeed('reset-1')
  if (mode === '--verify') {
    const second = await resetAndSeed('reset-2')
    assert(first && second)
    console.log(`Snapshots in ${evidence}. Raw equality: ${first.raw === second.raw}`)
    assert(first.normalized === second.normalized, 'Normalized journey responses differ')
    console.log('Normalized responses match for all four journeys')
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  writeSync(2, message + '\n')
  // A failed TestNetwork.create can leave in-process listeners before it returns.
  process.exit(1)
})
