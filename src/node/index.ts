import { fileURLToPath } from 'node:url'
import type { NodePlugin, PluginRequestContext } from 'acorn-plugin-types'
import { CHANGED_CHANNEL, HOST_NAME, isPort, PLUGIN_ID, SHA256, TUNNEL_ID } from '../wire.ts'
import { createService, Refusal, type Service } from './service.ts'
import { createStore, parseHostNames } from './store.ts'

// The node half: routes over the service, and the plugin's lifecycle. Only a paired device may use
// the routes, because hosting a tunnel opens this machine's ports, the hosts and trust routes change
// what this machine believes about names, and an agent's task credential reaches plugin routes too.

/** The page re-reads on every frame, and a busy tunnel prints a lot, so frames go out at most this often. */
const CHANGED_EVERY_MS = 250

const fail = (status: number, message: string) => Response.json({ error: { code: String(status), message } }, { status })

const body = async (request: Request): Promise<Record<string, unknown>> => {
  const value = await request.json().catch(() => null)
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function createHandler(service: Service) {
  return async (request: Request, context: PluginRequestContext): Promise<Response> => {
    if (context.principal.kind !== 'device') return fail(403, 'Only a paired device can manage dev tunnels.')
    const { pathname } = new URL(request.url)
    // `/tunnels/my-app/ports/443` matches the route `/tunnels/:id/ports/:port`.
    const [resource = '', id = '', sub, port] = pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const route = [resource, id && ':id', sub, port && ':port'].filter(Boolean).join('/')
    if (resource === 'trust' ? id && !SHA256.test(id) : id && !TUNNEL_ID.test(id)) {
      return fail(400, resource === 'trust' ? 'A certificate is named by its SHA-256, 64 hex digits.' : 'Tunnel ids are lowercase letters, digits and dashes, 3 to 60 long.')
    }
    const done = async () => Response.json(await service.state())

    try {
      switch (`${request.method} /${route}`) {
        case 'GET /state':
          return done()
        case 'POST /refresh':
          service.refresh()
          return done()
        case 'POST /login': {
          const { provider } = await body(request)
          service.login(provider === 'microsoft' ? 'microsoft' : 'github')
          return done()
        }
        case 'DELETE /login':
          service.cancelLogin()
          return done()
        case 'POST /logout':
          await service.logout()
          return done()
        case 'POST /tunnels': {
          const { id: newId, ports } = await body(request)
          if (typeof newId !== 'string' || !TUNNEL_ID.test(newId)) return fail(400, 'Tunnel ids are lowercase letters, digits and dashes, 3 to 60 long.')
          const list = Array.isArray(ports) ? ports : []
          if (!list.every(isPort) || list.length > 32) return fail(400, 'Ports are whole numbers from 1 to 65535, at most 32.')
          await service.createTunnel(newId, [...new Set(list as number[])])
          return done()
        }
        case 'DELETE /tunnels/:id':
          await service.deleteTunnel(id)
          return done()
        case 'POST /tunnels/:id/ports': {
          const { port: added } = await body(request)
          if (!isPort(added)) return fail(400, 'A port is a whole number from 1 to 65535.')
          await service.addPort(id, added)
          return done()
        }
        case 'DELETE /tunnels/:id/ports/:port': {
          const number = Number(port)
          if (!isPort(number)) return fail(400, 'A port is a whole number from 1 to 65535.')
          await service.removePort(id, number)
          return done()
        }
        case 'POST /host/:id':
          await service.startHost(id)
          return done()
        case 'DELETE /host/:id':
          service.stopHost(id)
          return done()
        case 'POST /connect/:id':
          service.connect(id)
          return done()
        case 'DELETE /connect/:id':
          service.disconnect(id)
          return done()
        case 'PUT /host/:id/autostart':
        case 'PUT /connect/:id/autostart': {
          const { on } = await body(request)
          service.setAutostart(resource === 'host' ? 'host' : 'connect', id, on === true)
          return done()
        }
        case 'PUT /names': {
          const names = parseHostNames((await body(request)).names)
          if (!names) return fail(400, 'Send { names: [{ name, port }] }, at most 64, each a host name and a port.')
          service.setHostNames(names)
          return done()
        }
        case 'POST /checks':
          return Response.json(await service.checks())
        case 'POST /hosts':
          await service.updateHostsFile()
          return done()
        case 'POST /trust': {
          const { name, port: certPort, sha256 } = await body(request)
          if (typeof name !== 'string' || !HOST_NAME.test(name) || !isPort(certPort) || typeof sha256 !== 'string' || !SHA256.test(sha256)) {
            return fail(400, 'Send { name, port, sha256 } for a certificate the checks offered.')
          }
          await service.trust(name, certPort, sha256)
          return done()
        }
        case 'DELETE /trust/:id':
          await service.untrust(id)
          return done()
      }
    } catch (error) {
      if (error instanceof Refusal) return fail(error.status, error.message)
      throw error
    }
    return fail(404, 'Not found')
  }
}

let service: Service | null = null

const plugin: NodePlugin = {
  name: PLUGIN_ID,
  init(ctx) {
    if (!ctx.dataFolder) throw new Error('Dev tunnels needs its data folder. Check permissions.node.dataFolder.')
    let timer: ReturnType<typeof setTimeout> | null = null
    const changed = () => {
      timer ??= setTimeout(() => {
        timer = null
        ctx.events.send({ channel: CHANGED_CHANNEL })
      }, CHANGED_EVERY_MS)
    }
    service = createService({
      proc: ctx.core.proc,
      store: createStore(ctx.dataFolder),
      folder: ctx.dataFolder,
      helper: fileURLToPath(new URL('./helper.js', import.meta.url)),
      nodePath: process.execPath,
      changed,
      audit: (action, details) => ctx.audit.record(action, { details }),
    })
    ctx.routes.fetch(createHandler(service), { prefix: '', note: 'host and connect to dev tunnels from this Node, and check host names' })
  },
  ready() {
    void service?.boot().catch(() => {})
  },
  dispose() {
    service?.dispose()
    service = null
  },
}

export default plugin
