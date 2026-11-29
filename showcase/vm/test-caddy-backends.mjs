// catches: Caddy forwarding a Showcase request to the wrong backend or dropping the search override
import {createServer} from 'node:http'

const [pdsPort, appViewPort] = process.argv.slice(2).map(Number)
for (const [backend, port] of [['pds', pdsPort], ['appview', appViewPort]]) {
  createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      backend,
      searchOverride: req.headers['x-bsky-search-v2-override'] ?? null,
    }))
  }).listen(port, '127.0.0.1')
}
