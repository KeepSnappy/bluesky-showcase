import {createHash} from 'node:crypto'
import {readdirSync, readFileSync} from 'node:fs'

const root = new URL('../', import.meta.url)
const files = ['lib', 'specs'].flatMap(dir =>
  readdirSync(new URL(dir + '/', root), {withFileTypes: true})
    .filter(file => file.isFile() && file.name.endsWith('.js'))
    .map(file => dir + '/' + file.name),
)

const hash = createHash('sha256')
for (const path of files.sort()) {
  const text = readFileSync(new URL(path, root), 'utf8').replace(/\r\n?/g, '\n')
  hash.update(path).update('\0').update(text).update('\0')
}
console.log(hash.digest('hex').slice(0, 12))
