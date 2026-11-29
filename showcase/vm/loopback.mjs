import {setDefaultResultOrder} from 'node:dns'
import {Server} from 'node:net'

// dev-env uses localhost URLs and omits the bind address on its TCP listeners.
setDefaultResultOrder('ipv4first')
const listen = Server.prototype.listen
Server.prototype.listen = function (address, ...args) {
  if (typeof address === 'number') {
    if (typeof args[0] === 'string') args.shift()
    return listen.call(this, address, '127.0.0.1', ...args)
  }
  if (address && typeof address === 'object' && 'port' in address) {
    return listen.call(this, {...address, host: '127.0.0.1'}, ...args)
  }
  // Fail closed if a dev-env update starts passing handles or a new signature.
  throw new Error('Unexpected dev-env listener signature')
}
