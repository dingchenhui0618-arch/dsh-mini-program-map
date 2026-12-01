#!/usr/bin/env node
// Demo host: runs the real plugin against the demo fixture over real HTTP.
//
// scripts/screenshot.mjs reuses this, and a user can run `npm run demo` to open
// the map without installing the plugin into a DSH profile. Nothing here is a
// mock: apply(), the scanner, the route and the HTML renderer are the same
// modules the plugin ships.

import http from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { apply } from '../src/host.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = join(here, '..', 'demo', 'fixture')

export async function startDemo(options) {
  const settings = options !== undefined && options !== null ? options : {}
  const disposers = []
  let registered
  const ctx = {
    tools: {
      register() {
        return function () {}
      },
    },
    webServer: {
      register(route) {
        registered = route
        return function () {
          registered = undefined
        }
      },
    },
    get() {
      return undefined
    },
    on() {
      return function () {}
    },
    effect(fn) {
      const dispose = fn()
      const wrapped = typeof dispose === 'function' ? dispose : function () {}
      disposers.push(wrapped)
      return wrapped
    },
  }

  apply(ctx, { defaultRoot: settings.fixture || fixture })
  if (registered === undefined) throw new Error('demo: webServer route was not registered')

  const server = http.createServer(function (req, res) {
    if (registered !== undefined && req.url && req.url.startsWith('/dsh-mini-program-map')) {
      Promise.resolve(registered.handler(req, res)).catch(function (error) {
        res.statusCode = 500
        res.end(String(error && error.message ? error.message : error))
      })
      return
    }
    res.statusCode = 404
    res.end('not found')
  })

  await new Promise(function (resolveListen) {
    server.listen(settings.port || 0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const url = 'http://127.0.0.1:' + address.port + '/dsh-mini-program-map/view'

  return {
    url: url,
    fixture: settings.fixture || fixture,
    async close() {
      for (const dispose of disposers.splice(0)) dispose()
      await new Promise(function (resolveClose) { server.close(resolveClose) })
    },
  }
}

const isMain = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  const demo = await startDemo({})
  process.stdout.write('dsh-mini-program-map demo: ' + demo.url + '\n')
  process.stdout.write('fixture: ' + demo.fixture + '\n')
  process.stdout.write('Ctrl+C 结束\n')
}
