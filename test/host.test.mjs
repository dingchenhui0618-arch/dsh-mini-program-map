import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../src/host.js'

const FIXTURE = 'demo/fixture'

function setup(options) {
  const settings = options !== undefined ? options : {}
  const routes = []
  const tools = []
  const disposers = []

  const webServer = {
    register(route) {
      if (settings.registerThrows === true) throw new Error('webServer.register is unavailable')
      routes.push(route)
      return function () {
        const index = routes.indexOf(route)
        if (index >= 0) routes.splice(index, 1)
      }
    },
  }

  const services = { webServer: webServer }
  if (settings.workingDirectory !== undefined) services.workingDirectory = settings.workingDirectory

  const ctx = {
    webServer: webServer,
    get(name) {
      return services[name]
    },
    tools: {
      register(tool) {
        if (settings.toolThrows === true) throw new Error('tools.register is unavailable')
        tools.push(tool)
        return function () {
          const index = tools.indexOf(tool)
          if (index >= 0) tools.splice(index, 1)
        }
      },
    },
    effect(fn) {
      const dispose = fn()
      disposers.push(typeof dispose === 'function' ? dispose : function () {})
      return dispose
    },
    on() {
      return function () {}
    },
  }

  apply(ctx, { defaultRoot: settings.defaultRoot })
  return {
    routes: routes,
    tools: tools,
    dispose() {
      for (const dispose of disposers.splice(0)) dispose()
    },
  }
}

function makeReq(method, url, body) {
  if (method !== 'POST' && body === undefined) {
    return { method: method, url: url, on() { return this } }
  }
  const stream = Readable.from([JSON.stringify(body === undefined ? {} : body)])
  stream.method = method
  stream.url = url
  return stream
}

function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    headersSent: false,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value
    },
    end(chunk) {
      this.body = chunk
      this.headersSent = true
    },
  }
  return res
}

async function callRoute(route, method, url, body) {
  const res = makeRes()
  await route.handler(makeReq(method, url, body), res)
  return res
}

function jsonBody(res) {
  return JSON.parse(String(res.body))
}

test('the plugin registers a tool and the page map route', () => {
  const h = setup({ defaultRoot: FIXTURE })
  assert.equal(h.tools.length, 1)
  assert.equal(h.tools[0].name, 'mini_program_map')
  assert.equal(h.routes.length, 1)
  assert.equal(h.routes[0].kind, 'prefix')
  assert.equal(h.routes[0].path, '/dsh-mini-program-map')
  h.dispose()
  assert.equal(h.tools.length, 0)
  assert.equal(h.routes.length, 0)
})

test('the tool scans, returns a summary, and remembers the root for the panel', async () => {
  const h = setup({})
  const result = await h.tools[0].execute({ root: FIXTURE }, { agent: { id: 'a' } })
  assert.equal(result.ok, true)
  assert.equal(result.stats.pages, 10)
  assert.equal(result.stats.deadLinks, 4)
  assert.equal(result.findings.missingPages.length, 2)
  assert.match(result.summary, /页面 10/)
  assert.match(result.view, /\/dsh-mini-program-map\/view\?root=/)

  const state = jsonBody(await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/state'))
  assert.equal(state.ok, true)
  assert.equal(state.scans, 1)
  assert.equal(state.snapshot.stats.pages, 10)
})

test('the tool can use the session working directory as the default root', async () => {
  const h = setup({
    workingDirectory: {
      async ensure() { return 'demo/fixture' },
    },
  })
  const result = await h.tools[0].execute({}, { agent: { id: 'a' } })
  assert.equal(result.stats.pages, 10)
})

test('the tool reports scan failures instead of returning a half-built graph', async () => {
  const h = setup({})
  await assert.rejects(
    () => h.tools[0].execute({ root: 'D:\\no-such-mini-program' }, {}),
    /\[dsh-mini-program-map\] 目录不存在/,
  )
})

test('GET /view renders the real map and accepts focus/select', async () => {
  const h = setup({ defaultRoot: FIXTURE })
  const res = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/view?select=' + encodeURIComponent('pages/mine/index'))
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8')
  const html = String(res.body)
  assert.match(html, /<svg id="map"/)
  assert.match(html, /<h2>我的<\/h2>/)
  assert.match(html, /data-node="ghost:pages\/pay\/index"/)

  const issues = String((await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/view?focus=issues&select=' + encodeURIComponent('ghost:pages/pay/index'))).body)
  assert.match(issues, /data-action="issues" checked/)
  assert.match(issues, /缺失目标/)

  const poisoned = String((await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/view?select=' + encodeURIComponent('pages/mine/index') + '&root=' + encodeURIComponent('D:\\no-such-dir'))).body)
  assert.match(poisoned, /扫描失败/)
})

test('GET /shot serves only screenshots matched by the last scan', async () => {
  const h = setup({ defaultRoot: FIXTURE })
  await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/view')
  const res = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/shot?page=pages%2Fmine%2Findex')
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  const expected = readFileSync(join(FIXTURE, 'miniprogram', 'screenshots', 'mine.png'))
  assert.equal(Buffer.compare(Buffer.from(res.body), expected), 0)

  const noPage = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/shot?page=pages%2Forder%2Findex')
  assert.equal(noPage.statusCode, 404)
  const unknown = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/shot?page=pages%2Fnope%2Findex')
  assert.equal(unknown.statusCode, 404)
  const noQuery = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/shot')
  assert.equal(noQuery.statusCode, 404)
})

test('POST /scan scans on demand and rejects a bad root', async () => {
  const h = setup({})
  const ok = await callRoute(h.routes[0], 'POST', '/dsh-mini-program-map/scan', { root: FIXTURE })
  assert.equal(ok.statusCode, 200)
  const payload = jsonBody(ok)
  assert.equal(payload.ok, true)
  assert.equal(payload.snapshot.stats.pages, 10)

  const missingRoot = await callRoute(h.routes[0], 'POST', '/dsh-mini-program-map/scan', {})
  assert.equal(missingRoot.statusCode, 400)
  assert.equal(jsonBody(missingRoot).error, 'missing root')

  const bad = await callRoute(h.routes[0], 'POST', '/dsh-mini-program-map/scan', { root: 'D:\\no-such-dir' })
  assert.equal(bad.statusCode, 400)
  assert.match(jsonBody(bad).error, /目录不存在/)
})

test('state is empty before the first scan and health stays cheap', async () => {
  const h = setup({})
  const state = jsonBody(await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/state'))
  assert.equal(state.ok, false)
  assert.equal(state.snapshot, null)
  const health = jsonBody(await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/health'))
  assert.equal(health.ok, true)
  assert.equal(health.scans, 0)
})

test('unknown methods and verbs are reported, not crashed', async () => {
  const h = setup({})
  const unknown = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/whatever')
  assert.equal(unknown.statusCode, 404)
  const put = await callRoute(h.routes[0], 'PUT', '/dsh-mini-program-map/state', {})
  assert.equal(put.statusCode, 405)
})

test('a webServer that refuses to register leaves the scanner usable', async () => {
  const h = setup({ registerThrows: true })
  assert.equal(h.routes.length, 0)
  const result = await h.tools[0].execute({ root: FIXTURE }, {})
  assert.equal(result.stats.pages, 10)
})

test('a tools service that refuses to register leaves the map usable', async () => {
  const h = setup({ toolThrows: true, defaultRoot: FIXTURE })
  assert.equal(h.tools.length, 0)
  const res = await callRoute(h.routes[0], 'GET', '/dsh-mini-program-map/view')
  assert.equal(res.statusCode, 200)
  assert.match(String(res.body), /<svg id="map"/)
})

test('unloading disposes both registrations', () => {
  const h = setup({ defaultRoot: FIXTURE })
  assert.equal(h.tools.length, 1)
  assert.equal(h.routes.length, 1)
  h.dispose()
  assert.equal(h.tools.length, 0)
  assert.equal(h.routes.length, 0)
})

test('the built host module and client bundle agree with src/', async () => {
  const host = await import('../lib/index.js')
  assert.equal(host.name, 'dsh-mini-program-map')
  assert.equal(typeof host.apply, 'function')
  const client = await import('node:fs').then((fs) => fs.readFileSync('lib/client.js', 'utf8'))
  assert.match(client, /__ModuleLoader__\.load/)
  assert.match(client, /mini-program-map/)
})
