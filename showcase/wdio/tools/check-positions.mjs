import {readFileSync} from 'node:fs'

const lists = ['feed', 'thread', 'profile', 'media']
const tolerance = 1

try {
  const paths = process.argv.slice(2)
  if (!paths.length) throw new Error('Usage: node tools/check-positions.mjs <y.jsonl> [<y.jsonl> ...]')
  const feedTops = []

  for (const path of paths) {
    const rows = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const positions = rows.filter(row => row.list !== 'root')
    const rowsPerRun = lists.length * 2
    if (!positions.length || positions.length % rowsPerRun !== 0) {
      throw new Error(path + ': missing first-row position records')
    }

    for (let i = 0; i < positions.length; i += rowsPerRun) {
      const run = path + ' run ' + (i / rowsPerRun + 1)
      for (const [index, list] of lists.entries()) {
        const [start, top] = positions.slice(i + index * 2, i + index * 2 + 2)
        if (start.list !== list || start.phase !== 'start' || top.list !== list ||
            top.phase !== 'top' || !Number.isFinite(start.y) || !Number.isFinite(top.y)) {
          throw new Error(run + ': invalid ' + list + ' first-row positions')
        }
        const offset = top.y - start.y
        console.log(run + ' ' + list + ': ' + start.y + ' → ' + top.y + ' (offset ' + offset + ')')
        if (list === 'feed') feedTops.push(top.y)
        else if (Math.abs(offset) > tolerance) throw new Error(run + ': ' + list + ' did not return to its start y')
      }
    }
  }

  const spread = Math.max(...feedTops) - Math.min(...feedTops)
  if (spread > tolerance) throw new Error('Feed return y differs across runs by ' + spread + ' (limit 1)')
  console.log('positions OK (' + feedTops.length + ' runs; feed return y spread ' + spread + ')')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
