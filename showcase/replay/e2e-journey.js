import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'

const [checkout, target, output] = process.argv.slice(2)
try {
  const require = createRequire(join(checkout, 'showcase/e2e/package.json'))
  const {parse} = require('yaml')
  const config = parse(readFileSync(join(checkout, 'keepsnappy.yml'), 'utf8'))
  const command = config?.flows?.command
  if (config?.flows?.runner !== 'command' || !Array.isArray(command) ||
      !command.every(arg => typeof arg === 'string') || !command[0] ||
      command.includes('--output') || command.some(arg => arg.startsWith('--output='))) {
    throw new Error('Expected flows.command in PR #8 keepsnappy.yml with no --output override')
  }
  const targetIndex = command.indexOf('--target') + 1
  if (!targetIndex || !['ios', 'android'].includes(command[targetIndex])) {
    throw new Error('Expected --target ios or android in flows.command')
  }
  if (target !== '--check-only') {
    command[targetIndex] = target
    const result = spawnSync(command[0], [...command.slice(1), '--output', output], {
      cwd: checkout, stdio: 'inherit',
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
